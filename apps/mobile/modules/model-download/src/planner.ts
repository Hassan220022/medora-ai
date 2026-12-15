/**
 * Pure planning logic: storage reservation, chunk resume planning, rollback
 * eligibility, and revocation-check freshness. No I/O — native supplies the
 * facts (free bytes, verified-chunk bitmap, installed records), this decides.
 */

import { compareSemver, parseSemver } from "./manifest";
import type { InstalledModelRecord, ModelManifest } from "./types";

/** Headroom for metadata, chunk temp files, and filesystem slack. */
export const MIN_OVERHEAD_BYTES = 64 * 1024 * 1024;
/** Fraction of the download reserved as extra headroom on top of the floor. */
export const OVERHEAD_FRACTION = 0.01;

export function overheadBytesFor(downloadBytes: number): number {
  return Math.max(
    MIN_OVERHEAD_BYTES,
    Math.ceil(downloadBytes * OVERHEAD_FRACTION),
  );
}

export interface StoragePlanInput {
  /** Bytes of the model being downloaded (manifest.downloadBytes). */
  downloadBytes: number;
  /** Free bytes on the volume right now (native-reported). */
  freeBytes: number;
  /**
   * Bytes of the currently installed revision of the same model, when this
   * download is an update. The old revision stays on disk (usable + rollback
   * target) until the new one is verified and atomically swapped in.
   */
  installedBytes?: number;
  /** Verified staging bytes already on disk for this exact revision. */
  alreadyStagedBytes?: number;
}

export interface StoragePlan {
  isUpdate: boolean;
  /** Free bytes that must exist before starting/resuming. */
  requiredFreeBytes: number;
  /** Old + new + overhead: total footprint at the peak of an update. */
  peakFootprintBytes: number;
  overheadBytes: number;
  canProceed: boolean;
  /** Bytes the user must free up; 0 when canProceed. */
  shortfallBytes: number;
}

/**
 * PRD §4: updates reserve old + new + temp (~10 GB for two 4.69 GB
 * revisions) and must not start when storage is inadequate. The old file is
 * already occupying disk, so the *free-space* requirement is new + overhead;
 * peakFootprintBytes is the number to show the user.
 */
export function planStorage(input: StoragePlanInput): StoragePlan {
  const installedBytes = input.installedBytes ?? 0;
  const alreadyStaged = Math.min(
    input.alreadyStagedBytes ?? 0,
    input.downloadBytes,
  );
  const overheadBytes = overheadBytesFor(input.downloadBytes);
  const requiredFreeBytes =
    input.downloadBytes - alreadyStaged + overheadBytes;
  const peakFootprintBytes =
    installedBytes + input.downloadBytes + overheadBytes;
  const shortfallBytes = Math.max(0, requiredFreeBytes - input.freeBytes);
  return {
    isUpdate: installedBytes > 0,
    requiredFreeBytes,
    peakFootprintBytes,
    overheadBytes,
    canProceed: shortfallBytes === 0,
    shortfallBytes,
  };
}

/** Byte offset of each chunk in the assembled file, keyed by chunk index. */
export function chunkOffsets(manifest: ModelManifest): Map<number, number> {
  const offsets = new Map<number, number>();
  let offset = 0;
  for (const chunk of [...manifest.chunks].sort((a, b) => a.index - b.index)) {
    offsets.set(chunk.index, offset);
    offset += chunk.bytes;
  }
  return offsets;
}

export interface ResumeChunk {
  index: number;
  offset: number;
  bytes: number;
  sha256: string;
  url: string;
}

export interface ResumePlan {
  /** Chunks still to download, in index order. */
  missingChunks: ResumeChunk[];
  verifiedChunkIndexes: number[];
  verifiedBytes: number;
  remainingBytes: number;
  totalBytes: number;
  /** True when every chunk is verified; only whole-file verify remains. */
  complete: boolean;
}

/**
 * Plan a resume from the persisted verified-chunk bitmap. Accepts either a
 * boolean bitmap (position = chunk index) or an iterable of verified
 * indexes. Out-of-range and duplicate entries are ignored — a corrupt
 * sidecar must degrade to re-downloading, never to trusting bad offsets.
 * A chunk counts as verified only after its SHA-256 matched and its bytes
 * were fsynced into the staging file (native guarantees this ordering).
 */
export function planResume(
  manifest: ModelManifest,
  verified: Iterable<number> | readonly boolean[],
): ResumePlan {
  const verifiedSet = new Set<number>();
  const isBitmap =
    Array.isArray(verified) &&
    verified.every((entry) => typeof entry === "boolean");
  if (isBitmap) {
    (verified as readonly boolean[]).forEach((flag, index) => {
      if (flag) verifiedSet.add(index);
    });
  } else {
    for (const index of verified as Iterable<number>) {
      if (Number.isSafeInteger(index)) verifiedSet.add(index);
    }
  }

  const offsets = chunkOffsets(manifest);
  const missingChunks: ResumeChunk[] = [];
  const verifiedChunkIndexes: number[] = [];
  let verifiedBytes = 0;

  for (const chunk of [...manifest.chunks].sort((a, b) => a.index - b.index)) {
    if (verifiedSet.has(chunk.index)) {
      verifiedChunkIndexes.push(chunk.index);
      verifiedBytes += chunk.bytes;
    } else {
      missingChunks.push({
        index: chunk.index,
        offset: offsets.get(chunk.index) ?? 0,
        bytes: chunk.bytes,
        sha256: chunk.sha256,
        url: chunk.url,
      });
    }
  }

  return {
    missingChunks,
    verifiedChunkIndexes,
    verifiedBytes,
    remainingBytes: manifest.downloadBytes - verifiedBytes,
    totalBytes: manifest.downloadBytes,
    complete: missingChunks.length === 0,
  };
}

export interface RollbackInput {
  /** Currently active record. */
  active: InstalledModelRecord;
  /** Retained previous revision, if any. */
  candidate: InstalledModelRecord | null;
  /**
   * Whether the candidate revision is still approved: its manifest was
   * signature-verified at install time AND the latest signed registry state
   * seen online does not revoke it. Caller supplies this; unknown = false.
   */
  candidateStillApproved: boolean;
  /** Installed LiteRT-LM runtime version. */
  runtimeVersion: string;
}

export interface RollbackDecision {
  eligible: boolean;
  /** Human-readable blockers; empty when eligible. */
  reasons: string[];
}

/**
 * PRD §4: rollback only to a still-approved version. Never roll back to a
 * revoked revision, a different model, the same revision, or a revision the
 * installed runtime cannot load.
 */
export function evaluateRollback(input: RollbackInput): RollbackDecision {
  const reasons: string[] = [];
  const { active, candidate } = input;
  if (!candidate) {
    return { eligible: false, reasons: ["No previous revision is retained."] };
  }
  if (candidate.modelId !== active.modelId) {
    reasons.push("Rollback candidate is a different model.");
  }
  if (candidate.revision === active.revision) {
    reasons.push("Rollback candidate is the active revision.");
  }
  if (candidate.state === "revoked" || candidate.revokedAt) {
    reasons.push("Rollback candidate has been revoked.");
  }
  if (!input.candidateStillApproved) {
    reasons.push("Rollback candidate is not confirmed still-approved.");
  }
  if (!/^[a-f0-9]{64}$/i.test(candidate.sha256) || candidate.bytes <= 0) {
    reasons.push("Rollback candidate record is incomplete.");
  }
  if (
    !parseSemver(candidate.runtimeMinVersion) ||
    !parseSemver(input.runtimeVersion) ||
    compareSemver(input.runtimeVersion, candidate.runtimeMinVersion) < 0
  ) {
    reasons.push(
      `Installed runtime ${input.runtimeVersion} cannot load the candidate (needs >= ${candidate.runtimeMinVersion}).`,
    );
  }
  return { eligible: reasons.length === 0, reasons };
}

/**
 * Offline revocation risk policy (README): a signed revocation is enforced
 * the moment it is seen online. Offline, the installed approved model keeps
 * working — bricking a medical app for lack of connectivity is its own
 * hazard — but staleness escalates:
 *   fresh  (<= 30 days): no UI.
 *   stale  (31–90 days): show "connect to verify model status" notice.
 *   expired (> 90 days or never checked): notice + block NEW downloads and
 *           updates until a revocation check succeeds; existing model
 *           remains usable.
 */
export type RevocationFreshness = "fresh" | "stale" | "expired";

export const REVOCATION_STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const REVOCATION_EXPIRED_AFTER_MS = 90 * 24 * 60 * 60 * 1000;

export function evaluateRevocationFreshness(
  lastRevocationCheckAt: string | undefined,
  nowMs: number = Date.now(),
): { freshness: RevocationFreshness; blocksNewDownloads: boolean } {
  if (!lastRevocationCheckAt) {
    return { freshness: "expired", blocksNewDownloads: true };
  }
  const checkedMs = Date.parse(lastRevocationCheckAt);
  if (Number.isNaN(checkedMs)) {
    return { freshness: "expired", blocksNewDownloads: true };
  }
  const ageMs = Math.max(0, nowMs - checkedMs);
  if (ageMs <= REVOCATION_STALE_AFTER_MS) {
    return { freshness: "fresh", blocksNewDownloads: false };
  }
  if (ageMs <= REVOCATION_EXPIRED_AFTER_MS) {
    return { freshness: "stale", blocksNewDownloads: false };
  }
  return { freshness: "expired", blocksNewDownloads: true };
}

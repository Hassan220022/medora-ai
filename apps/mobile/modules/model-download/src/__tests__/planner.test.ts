// Jest globals (describe/expect/it) — unified runner, see jest.config.js.

import {
  chunkOffsets,
  evaluateRevocationFreshness,
  evaluateRollback,
  overheadBytesFor,
  planResume,
  planStorage,
} from "../planner";
import type { InstalledModelRecord, ModelManifest } from "../types";

const GIB = 1024 * 1024 * 1024;
/** 4.69 GB as in the PRD (decimal GB, as published for the checkpoint). */
const MODEL_BYTES = 4_690_000_000;

function manifest(): ModelManifest {
  return {
    modelId: "medgemma-1.5-4b-it",
    revision: "2026-12-01",
    runtimeMinVersion: "0.20.1",
    downloadBytes: 600,
    sha256: "a".repeat(64),
    chunks: [
      { index: 0, bytes: 100, sha256: "b".repeat(64), url: "https://x.example/0" },
      { index: 1, bytes: 200, sha256: "c".repeat(64), url: "https://x.example/1" },
      { index: 2, bytes: 300, sha256: "d".repeat(64), url: "https://x.example/2" },
    ],
    licenseNotice: "HAI-DEF terms apply.",
    policyVersion: "2026.12.1",
    supportedFeatures: ["text"],
    signedAt: "2026-12-01T00:00:00.000Z",
    signature: Buffer.alloc(64).toString("base64"),
    revoked: false,
  };
}

function record(overrides: Partial<InstalledModelRecord> = {}): InstalledModelRecord {
  return {
    modelId: "medgemma-1.5-4b-it",
    revision: "2026-12-01",
    bytes: MODEL_BYTES,
    sha256: "a".repeat(64),
    installedAt: "2026-12-01T00:00:00.000Z",
    runtimeMinVersion: "0.20.1",
    policyVersion: "2026.12.1",
    state: "active",
    relativePath: "models/medgemma-1.5-4b-it/2026-12-01/model.bin",
    ...overrides,
  };
}

describe("planStorage", () => {
  it("fresh install requires download + overhead free", () => {
    const overhead = overheadBytesFor(MODEL_BYTES);
    const plan = planStorage({
      downloadBytes: MODEL_BYTES,
      freeBytes: MODEL_BYTES + overhead,
    });
    expect(plan.isUpdate).toBe(false);
    expect(plan.requiredFreeBytes).toBe(MODEL_BYTES + overhead);
    expect(plan.canProceed).toBe(true);
    expect(plan.shortfallBytes).toBe(0);
  });

  it("update reserves old + new + temp (~10 GB peak for two 4.69 GB revisions)", () => {
    const plan = planStorage({
      downloadBytes: MODEL_BYTES,
      freeBytes: 20 * GIB,
      installedBytes: MODEL_BYTES,
    });
    expect(plan.isUpdate).toBe(true);
    expect(plan.peakFootprintBytes).toBe(
      MODEL_BYTES * 2 + overheadBytesFor(MODEL_BYTES),
    );
    expect(plan.peakFootprintBytes).toBeGreaterThan(9_380_000_000);
    // Free-space requirement excludes the already-resident old revision.
    expect(plan.requiredFreeBytes).toBe(
      MODEL_BYTES + overheadBytesFor(MODEL_BYTES),
    );
  });

  it("blocks with an exact shortfall when storage is inadequate", () => {
    const plan = planStorage({
      downloadBytes: MODEL_BYTES,
      freeBytes: MODEL_BYTES,
      installedBytes: MODEL_BYTES,
    });
    expect(plan.canProceed).toBe(false);
    expect(plan.shortfallBytes).toBe(overheadBytesFor(MODEL_BYTES));
  });

  it("credits already-staged verified bytes on resume", () => {
    const plan = planStorage({
      downloadBytes: MODEL_BYTES,
      freeBytes: overheadBytesFor(MODEL_BYTES),
      alreadyStagedBytes: MODEL_BYTES,
    });
    expect(plan.canProceed).toBe(true);
    expect(plan.requiredFreeBytes).toBe(overheadBytesFor(MODEL_BYTES));
  });
});

describe("planResume", () => {
  it("computes offsets and missing chunks from a bitmap", () => {
    expect([...chunkOffsets(manifest()).entries()]).toEqual([
      [0, 0],
      [1, 100],
      [2, 300],
    ]);
    const plan = planResume(manifest(), [true, false, true]);
    expect(plan.verifiedChunkIndexes).toEqual([0, 2]);
    expect(plan.verifiedBytes).toBe(400);
    expect(plan.remainingBytes).toBe(200);
    expect(plan.complete).toBe(false);
    expect(plan.missingChunks).toEqual([
      expect.objectContaining({ index: 1, offset: 100, bytes: 200 }),
    ]);
  });

  it("accepts an index iterable and ignores junk entries", () => {
    const plan = planResume(manifest(), [2, 2, 99, -1, 0]);
    expect(plan.verifiedChunkIndexes).toEqual([0, 2]);
    expect(plan.missingChunks.map((c) => c.index)).toEqual([1]);
  });

  it("reports complete when every chunk is verified", () => {
    const plan = planResume(manifest(), [true, true, true]);
    expect(plan.complete).toBe(true);
    expect(plan.remainingBytes).toBe(0);
    expect(plan.missingChunks).toEqual([]);
  });

  it("empty bitmap plans a full download", () => {
    const plan = planResume(manifest(), []);
    expect(plan.verifiedBytes).toBe(0);
    expect(plan.missingChunks.map((c) => c.offset)).toEqual([0, 100, 300]);
  });
});

describe("evaluateRollback", () => {
  const active = record({ revision: "2026-12-10", state: "active" });
  const candidate = record({ revision: "2026-12-01", state: "rollback" });

  it("allows rollback to a still-approved previous revision", () => {
    const decision = evaluateRollback({
      active,
      candidate,
      candidateStillApproved: true,
      runtimeVersion: "0.20.1",
    });
    expect(decision).toEqual({ eligible: true, reasons: [] });
  });

  it("refuses revoked, unapproved, same-revision, and missing candidates", () => {
    expect(
      evaluateRollback({
        active,
        candidate: { ...candidate, state: "revoked", revokedAt: "2026-12-12T00:00:00.000Z" },
        candidateStillApproved: true,
        runtimeVersion: "0.20.1",
      }).eligible,
    ).toBe(false);
    expect(
      evaluateRollback({
        active,
        candidate,
        candidateStillApproved: false,
        runtimeVersion: "0.20.1",
      }).eligible,
    ).toBe(false);
    expect(
      evaluateRollback({
        active,
        candidate: { ...candidate, revision: active.revision },
        candidateStillApproved: true,
        runtimeVersion: "0.20.1",
      }).eligible,
    ).toBe(false);
    expect(
      evaluateRollback({
        active,
        candidate: null,
        candidateStillApproved: true,
        runtimeVersion: "0.20.1",
      }).eligible,
    ).toBe(false);
  });

  it("refuses when the runtime cannot load the candidate", () => {
    const decision = evaluateRollback({
      active,
      candidate: { ...candidate, runtimeMinVersion: "0.22.0" },
      candidateStillApproved: true,
      runtimeVersion: "0.20.1",
    });
    expect(decision.eligible).toBe(false);
    expect(decision.reasons.join(" ")).toContain("0.22.0");
  });
});

describe("evaluateRevocationFreshness", () => {
  const now = Date.parse("2026-12-15T00:00:00.000Z");
  const daysAgo = (days: number) =>
    new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

  it("fresh within 30 days, stale to 90, expired after", () => {
    expect(evaluateRevocationFreshness(daysAgo(1), now).freshness).toBe("fresh");
    expect(evaluateRevocationFreshness(daysAgo(30), now).freshness).toBe("fresh");
    expect(evaluateRevocationFreshness(daysAgo(31), now)).toEqual({
      freshness: "stale",
      blocksNewDownloads: false,
    });
    expect(evaluateRevocationFreshness(daysAgo(91), now)).toEqual({
      freshness: "expired",
      blocksNewDownloads: true,
    });
  });

  it("never-checked and garbage timestamps block new downloads", () => {
    expect(evaluateRevocationFreshness(undefined, now).blocksNewDownloads).toBe(true);
    expect(evaluateRevocationFreshness("not-a-date", now).blocksNewDownloads).toBe(true);
  });
});

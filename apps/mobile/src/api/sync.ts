import * as Network from "expo-network";

import type { SyncChange } from "@medora/contracts";

import { useAppStore } from "../state/store";
import type { SyncOutboxItem } from "../shared/types";
import { ApiError, api } from "./client";

/**
 * Outbox sync (PRD §6, P1 connected features).
 *
 * Rules enforced here:
 *  - Local-only mode (store.localOnly, the P0 default) never uploads:
 *    flushOutbox() is a no-op that leaves the outbox untouched.
 *  - Consent re-check per upload: items whose payload records a revoked /
 *    not-granted consent, or whose patient scope has a latest sync consent
 *    of granted=false in the local consent ledger, are held back (marked
 *    as an attempt with a non-PHI error code), never sent. The enqueue path
 *    must record consent before enqueueing, and the server re-checks
 *    consent + scope on every batch — client checks are defense in depth,
 *    not authorization.
 *  - One batch attempt per flush; failures mark attempts and the caller
 *    schedules the next flush using nextBackoffMs(). No last-write-wins:
 *    server conflicts are returned in the batch response for explicit
 *    resolution, and conflicted items stay in the outbox.
 *  - Error strings stored on outbox items are codes only — never payloads.
 */

export async function isOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.isConnected === true && state.isInternetReachable !== false;
  } catch {
    return false;
  }
}

/** Exponential backoff with cap, for scheduling the next flush. */
export function nextBackoffMs(attempts: number): number {
  const base = 1_000;
  const cap = 5 * 60_000;
  const exp = Math.min(attempts, 10);
  return Math.min(cap, base * 2 ** exp);
}

function parsePayload(item: SyncOutboxItem): Record<string, unknown> {
  try {
    const parsed = JSON.parse(item.payloadJson) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toSyncChange(item: SyncOutboxItem): SyncChange {
  const payload = parsePayload(item);
  const version =
    typeof payload.version === "number" && payload.version > 0
      ? Math.floor(payload.version)
      : 1;
  return {
    entity: item.entity,
    // Outbox entity IDs are UUIDs by construction (repositories contract);
    // the server validates and rejects anything else.
    entityId: item.entityId as SyncChange["entityId"],
    version,
    tombstone: item.operation === "delete",
    payload: item.operation === "delete" ? undefined : payload,
    updatedAt: item.createdAt,
  };
}

type Repositories = typeof import("../db/repositories").repositories;

async function consentAllowsUpload(
  repositories: Repositories,
  item: SyncOutboxItem,
): Promise<boolean> {
  const payload = parsePayload(item);
  if (payload.consentGranted === false || payload.consentRevoked === true) {
    return false;
  }
  const scope =
    typeof payload.patientScope === "string"
      ? payload.patientScope
      : typeof payload.patientScopeId === "string"
        ? payload.patientScopeId
        : null;
  if (!scope) return true;
  try {
    const events = await repositories.listConsent(scope);
    const syncEvents = events
      .filter((e) =>
        ["sync", "cloud_sync", "connected_sharing", "share"].includes(e.kind),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = syncEvents[syncEvents.length - 1];
    if (latest && !latest.granted) return false;
  } catch {
    // Consent ledger unreadable: fail closed for scoped uploads.
    return false;
  }
  return true;
}

export interface FlushResult {
  sent: number;
  failed: number;
}

/**
 * Flush the sync outbox once.
 * Returns {sent, failed}: sent = items removed after server acceptance;
 * failed = items attempted/held this flush that remain queued.
 * Offline: nothing is attempted or marked; failed = pending count.
 * Local-only: {sent: 0, failed: 0} and the outbox is left untouched.
 */
export async function flushOutbox(): Promise<FlushResult> {
  if (useAppStore.getState().localOnly) return { sent: 0, failed: 0 };

  // Dynamic import avoids a module cycle with the db layer and keeps sync
  // out of the cold-start path.
  const { repositories } = await import("../db/repositories");
  const items = await repositories.listOutbox();
  if (items.length === 0) return { sent: 0, failed: 0 };

  if (!(await isOnline())) return { sent: 0, failed: items.length };

  const sendable: SyncOutboxItem[] = [];
  let failed = 0;
  for (const item of items) {
    if (await consentAllowsUpload(repositories, item)) {
      sendable.push(item);
    } else {
      await repositories.markOutboxAttempt(item.id, "consent_not_granted");
      failed += 1;
    }
  }
  if (sendable.length === 0) return { sent: 0, failed };

  try {
    const response = await api.syncBatch(sendable.map(toSyncChange));
    // Per-item results, when the server provides them, decide removal;
    // otherwise the batch is all-or-nothing. Conflicts stay queued.
    const rejectedIds = new Set<string>();
    if (Array.isArray(response.results)) {
      for (const r of response.results) {
        if (r.status !== "accepted" && r.status !== "ok") {
          rejectedIds.add(r.entityId);
        }
      }
    }
    let sent = 0;
    for (const item of sendable) {
      if (rejectedIds.has(item.entityId)) {
        await repositories.markOutboxAttempt(item.id, "conflict");
        failed += 1;
      } else {
        await repositories.removeOutbox(item.id);
        sent += 1;
      }
    }
    return { sent, failed };
  } catch (err) {
    const code = err instanceof ApiError ? err.code : "server";
    for (const item of sendable) {
      await repositories.markOutboxAttempt(item.id, code);
    }
    return { sent: 0, failed: failed + sendable.length };
  }
}

export default flushOutbox;

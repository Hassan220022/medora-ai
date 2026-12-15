import { EventEmitter, requireOptionalNativeModule } from "expo-modules-core";

import { EngineError, isEngineErrorCode, mapNativeError } from "./errors";
import { EngineStateMachine } from "./engineStateMachine";
import type {
  DeviceCapabilities,
  EngineConfig,
  EngineEvent,
  EngineState,
  InferenceRequest,
  InstalledModel,
  MedicalEngine,
} from "./types";
import {
  assertModelId,
  assertScope,
  validateEngineConfig,
  validateInferenceRequest,
} from "./validation";

/** Native module name registered by MedgemmaModule.swift / MedgemmaModule.kt. */
export const NATIVE_MODULE_NAME = "Medgemma";

const EVENT_NAMES = [
  "downloadProgress",
  "engineState",
  "tokenBatch",
  "inferenceComplete",
  "inferenceError",
  "thermalWarning",
  "memoryWarning",
] as const;

/** Shape of the native side. All payloads are plain JSON-safe values. */
export interface NativeMedgemmaModule {
  probe(): Promise<DeviceCapabilities>;
  install(modelId: string): Promise<InstalledModel>;
  load(config: EngineConfig): Promise<void>;
  createSession(patientScope: string, policyId: string): Promise<string>;
  generate(request: InferenceRequest): Promise<{ requestId: string }>;
  cancel(requestId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  unload(): Promise<void>;
  remove(modelId: string): Promise<void>;
  addListener?: (eventName: string, listener: (payload: unknown) => void) => { remove(): void };
}

type EventSource = {
  addListener(eventName: string, listener: (payload: unknown) => void): { remove(): void };
};

interface SessionRecord {
  patientScope: string;
  policyId: string;
}

/**
 * TypeScript bridge implementing the `MedicalEngine` contract exactly.
 *
 * Responsibilities kept in JS (native sides enforce the same rules again):
 * - input validation before any native call (bounds, sandbox paths, tools);
 * - serialized `generate` calls — one active request, FIFO queue;
 * - stale-event guards: token/complete/error events for unknown, cancelled
 *   or already-finished requestIds are dropped, never delivered;
 * - session registry so patient-scope changes can close every session and
 *   unload (call `releaseForPatientChange()` / `unload()` on logout);
 * - engine state machine fed by native `engineState` events.
 *
 * No PHI is logged here. There is no cloud fallback anywhere in this module:
 * if the native engine cannot run, callers get a typed EngineError.
 */
export class MedgemmaEngine implements MedicalEngine {
  private readonly native: NativeMedgemmaModule;
  private readonly machine = new EngineStateMachine("absent");
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  private readonly subscriptions: { remove(): void }[] = [];
  private readonly sessions = new Map<string, SessionRecord>();
  private loadedConfig: EngineConfig | null = null;

  /** requestId currently executing natively, if any. */
  private activeRequestId: string | null = null;
  /** requestIds accepted (queued or active) and not yet finished. */
  private readonly liveRequestIds = new Set<string>();
  /** Queued requests cancelled before they reached native code. */
  private readonly cancelledQueued = new Set<string>();
  /** FIFO serialization chain for generate(). */
  private generateChain: Promise<void> = Promise.resolve();
  private disposed = false;

  /**
   * @param nativeModule injectable for tests; defaults to the real native
   *   module via `requireNativeModule("Medgemma")`.
   * @param eventSource injectable for tests; defaults to an expo-modules-core
   *   `EventEmitter` bound to the native module.
   */
  constructor(nativeModule?: NativeMedgemmaModule, eventSource?: EventSource) {
    const resolved = nativeModule ?? requireOptionalNativeModule<NativeMedgemmaModule>(NATIVE_MODULE_NAME);
    if (!resolved) throw new Error("Medgemma native module unavailable in this build");
    this.native = resolved;
    const source: EventSource =
      eventSource ??
      (typeof this.native.addListener === "function"
        ? (this.native as EventSource)
        : (new EventEmitter(this.native as never) as unknown as EventSource));
    for (const name of EVENT_NAMES) {
      this.subscriptions.push(
        source.addListener(name, (payload) => this.ingestNativeEvent(name, payload)),
      );
    }
  }

  get state(): EngineState {
    return this.machine.state;
  }

  /** Subscribe to typed engine events. Returns an unsubscribe function. */
  addEventListener(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Detach native listeners. Does not unload the model; call unload() first. */
  dispose(): void {
    this.disposed = true;
    for (const sub of this.subscriptions.splice(0)) sub.remove();
    this.listeners.clear();
  }

  async probe(): Promise<DeviceCapabilities> {
    this.assertUsable();
    try {
      const capabilities = await this.native.probe();
      if (capabilities.certifiedProfile === "unsupported") {
        this.machine.reset("unsupported");
      } else if (this.machine.state === "unsupported") {
        this.machine.reset("absent");
      }
      return capabilities;
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  /**
   * Verify an already-downloaded model asset and mark it ready.
   * The chunked download itself lives in the sibling model-download module
   * (see README "Install boundary"); if the asset is absent this rejects
   * with `offline_asset_unavailable` (or `license_not_accepted`) rather
   * than pretending an install happened.
   */
  async install(modelId: string): Promise<InstalledModel> {
    this.assertUsable();
    assertModelId(modelId);
    try {
      const installed = await this.native.install(modelId);
      this.machine.tryTransition("verifying");
      this.machine.tryTransition("ready");
      return installed;
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  async load(config: EngineConfig): Promise<void> {
    this.assertUsable();
    const validated = validateEngineConfig(config);
    this.machine.tryTransition("loading");
    try {
      await this.native.load(validated);
      this.loadedConfig = validated;
      this.machine.tryTransition("running");
    } catch (error) {
      this.loadedConfig = null;
      this.machine.tryTransition("error");
      throw mapNativeError(error);
    }
  }

  async createSession(patientScope: string, policyId: string): Promise<string> {
    this.assertUsable();
    assertScope(patientScope, "patientScope");
    assertScope(policyId, "policyId");
    try {
      const sessionId = await this.native.createSession(patientScope, policyId);
      this.sessions.set(sessionId, { patientScope, policyId });
      return sessionId;
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  /**
   * Queue a generation. Resolves with `{ requestId }` once the request has
   * been accepted by native code; tokens/completion arrive as events.
   * Requests run strictly one at a time in submission order.
   */
  generate(request: InferenceRequest): Promise<{ requestId: string }> {
    this.assertUsable();
    const validated = validateInferenceRequest(request, this.loadedConfig);
    const session = this.sessions.get(validated.sessionId);
    if (!session) {
      throw new EngineError("invalid_input", "Unknown or closed sessionId.");
    }
    if (session.patientScope !== validated.patientScope || session.policyId !== validated.policyId) {
      // Cross-patient / cross-policy leakage guard (PRD §5).
      throw new EngineError("invalid_input", "Request scope does not match its session.");
    }
    if (this.liveRequestIds.has(validated.requestId)) {
      throw new EngineError("invalid_input", "Duplicate requestId.");
    }
    this.liveRequestIds.add(validated.requestId);

    const run = async (): Promise<{ requestId: string }> => {
      if (this.cancelledQueued.delete(validated.requestId)) {
        this.liveRequestIds.delete(validated.requestId);
        this.emit({
          type: "inferenceComplete",
          requestId: validated.requestId,
          finishReason: "cancelled",
        });
        return { requestId: validated.requestId };
      }
      // Stays "active" until a terminal event (markTerminal), not merely
      // until native acceptance, so cancel() reaches native code mid-stream.
      this.activeRequestId = validated.requestId;
      try {
        return await this.native.generate(validated);
      } catch (error) {
        const mapped = mapNativeError(error);
        this.markTerminal(validated.requestId);
        this.emit({
          type: "inferenceError",
          requestId: validated.requestId,
          code: mapped.code,
          message: mapped.message,
        });
        throw mapped;
      }
    };

    const result = this.generateChain.then(run, run);
    // Keep the chain alive regardless of this request's outcome. The chain
    // tracks native acceptance, so a queued request starts only after the
    // previous one finished or was cancelled (see waitForTerminal below).
    this.generateChain = result.then(
      () => this.waitForTerminal(validated.requestId),
      () => undefined,
    );
    return result;
  }

  async cancel(requestId: string): Promise<void> {
    this.assertUsable();
    if (!this.liveRequestIds.has(requestId)) return; // stale cancel: no-op
    if (requestId !== this.activeRequestId) {
      this.cancelledQueued.add(requestId);
      return;
    }
    try {
      await this.native.cancel(requestId);
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    this.assertUsable();
    if (!this.sessions.delete(sessionId)) return; // already closed: no-op
    try {
      await this.native.closeSession(sessionId);
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  /**
   * Release everything on patient change / logout / memory warning:
   * cancel the active request, close all sessions, unload the model.
   */
  async releaseForPatientChange(): Promise<void> {
    if (this.activeRequestId) {
      await this.cancel(this.activeRequestId).catch(() => undefined);
    }
    for (const requestId of [...this.liveRequestIds]) {
      if (requestId !== this.activeRequestId) this.cancelledQueued.add(requestId);
    }
    for (const sessionId of [...this.sessions.keys()]) {
      await this.closeSession(sessionId).catch(() => undefined);
    }
    await this.unload();
  }

  async unload(): Promise<void> {
    this.assertUsable();
    try {
      await this.native.unload();
    } catch (error) {
      throw mapNativeError(error);
    } finally {
      this.loadedConfig = null;
      this.sessions.clear();
      if (this.machine.state === "running" || this.machine.state === "loading") {
        this.machine.tryTransition("ready");
      } else if (this.machine.state === "suspended") {
        this.machine.tryTransition("ready");
      }
    }
  }

  async remove(modelId: string): Promise<void> {
    this.assertUsable();
    assertModelId(modelId);
    try {
      await this.native.remove(modelId);
      if (this.loadedConfig?.modelId === modelId) this.loadedConfig = null;
      this.sessions.clear();
      this.machine.tryTransition("absent");
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  /* ---------------- internals ---------------- */

  private assertUsable(): void {
    if (this.disposed) {
      throw new EngineError("runtime_failure", "Engine bridge has been disposed.");
    }
  }

  private emit(event: EngineEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private terminalWaiters = new Map<string, () => void>();

  private waitForTerminal(requestId: string): Promise<void> {
    if (!this.liveRequestIds.has(requestId)) return Promise.resolve();
    return new Promise((resolve) => {
      this.terminalWaiters.set(requestId, resolve);
    });
  }

  private markTerminal(requestId: string): void {
    if (this.activeRequestId === requestId) this.activeRequestId = null;
    this.liveRequestIds.delete(requestId);
    this.cancelledQueued.delete(requestId);
    const waiter = this.terminalWaiters.get(requestId);
    if (waiter) {
      this.terminalWaiters.delete(requestId);
      waiter();
    }
  }

  /**
   * Normalise + guard native events. Unknown shapes are dropped; request
   * events for non-live requestIds are stale and dropped; thinking traces
   * are never forwarded (native sides strip them, and there is no event
   * type here that could carry one).
   */
  private ingestNativeEvent(name: (typeof EVENT_NAMES)[number], payload: unknown): void {
    if (this.disposed) return;
    const body = (payload ?? {}) as Record<string, unknown>;
    switch (name) {
      case "downloadProgress": {
        if (typeof body.modelId !== "string") return;
        this.machine.tryTransition("downloading");
        this.emit({
          type: "downloadProgress",
          modelId: body.modelId,
          receivedBytes: numberOrZero(body.receivedBytes),
          totalBytes: numberOrZero(body.totalBytes),
        });
        return;
      }
      case "engineState": {
        if (typeof body.state !== "string") return;
        const state = body.state as EngineState;
        if (!this.machine.tryTransition(state)) {
          // Illegal jump from native: trust neither side, force re-probe by
          // surfacing the raw state but keeping the machine consistent.
          this.machine.reset(state);
        }
        this.emit({ type: "engineState", state });
        return;
      }
      case "tokenBatch": {
        if (typeof body.requestId !== "string" || typeof body.text !== "string") return;
        if (!this.liveRequestIds.has(body.requestId)) return; // stale guard
        if (body.text.length === 0) return;
        this.emit({ type: "tokenBatch", requestId: body.requestId, text: body.text });
        return;
      }
      case "inferenceComplete": {
        if (typeof body.requestId !== "string") return;
        if (!this.liveRequestIds.has(body.requestId)) return; // stale guard
        const finishReason =
          body.finishReason === "length" || body.finishReason === "cancelled"
            ? body.finishReason
            : "stop";
        this.markTerminal(body.requestId);
        this.emit({ type: "inferenceComplete", requestId: body.requestId, finishReason });
        return;
      }
      case "inferenceError": {
        if (typeof body.requestId !== "string") return;
        if (!this.liveRequestIds.has(body.requestId)) return; // stale guard
        const code = isEngineErrorCode(body.code) ? body.code : "runtime_failure";
        this.markTerminal(body.requestId);
        // Native message is replaced with the generic per-code text so no
        // path/PHI-bearing string can reach UI or logs.
        this.emit({
          type: "inferenceError",
          requestId: body.requestId,
          code,
          message: new EngineError(code).message,
        });
        return;
      }
      case "thermalWarning": {
        this.emit({
          type: "thermalWarning",
          state: typeof body.state === "string" ? body.state : "unknown",
        });
        return;
      }
      case "memoryWarning": {
        this.emit({ type: "memoryWarning" });
        return;
      }
    }
  }
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

let shared: MedgemmaEngine | null = null;

/** Process-wide engine instance (native side owns exactly one engine). */
export function getMedgemmaEngine(): MedgemmaEngine {
  if (!shared) shared = new MedgemmaEngine();
  return shared;
}

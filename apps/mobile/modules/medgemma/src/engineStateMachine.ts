import type { EngineState } from "./types";

/**
 * Legal engine lifecycle transitions (PRD §4):
 * unsupported | absent | downloading | verifying | ready | loading |
 * running | suspended | error.
 *
 * Self-transitions are always legal (idempotent state re-emission, e.g.
 * repeated downloadProgress-adjacent `downloading` events).
 */
const TRANSITIONS: Readonly<Record<EngineState, readonly EngineState[]>> = {
  // Terminal for this device/session; only a fresh probe on new hardware
  // could change it, which constructs a new machine state via `reset`.
  unsupported: [],
  absent: ["downloading", "verifying", "unsupported", "error"],
  downloading: ["verifying", "absent", "error"],
  verifying: ["ready", "absent", "error"],
  ready: ["loading", "downloading", "absent", "unsupported", "error"],
  loading: ["running", "ready", "suspended", "error"],
  running: ["suspended", "ready", "loading", "error"],
  suspended: ["loading", "ready", "absent", "error"],
  // Recovery from error re-enters through a known-good checkpoint only.
  error: ["absent", "downloading", "verifying", "ready", "loading", "unsupported"],
};

export class IllegalEngineTransitionError extends Error {
  readonly from: EngineState;
  readonly to: EngineState;

  constructor(from: EngineState, to: EngineState) {
    super(`Illegal engine state transition: ${from} -> ${to}`);
    this.name = "IllegalEngineTransitionError";
    this.from = from;
    this.to = to;
    Object.setPrototypeOf(this, IllegalEngineTransitionError.prototype);
  }
}

export function canTransition(from: EngineState, to: EngineState): boolean {
  if (from === to) return true;
  return TRANSITIONS[from].includes(to);
}

export function legalNextStates(from: EngineState): readonly EngineState[] {
  return TRANSITIONS[from];
}

export class EngineStateMachine {
  private current: EngineState;
  private readonly listeners = new Set<(state: EngineState, previous: EngineState) => void>();

  constructor(initial: EngineState = "absent") {
    this.current = initial;
  }

  get state(): EngineState {
    return this.current;
  }

  onChange(listener: (state: EngineState, previous: EngineState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Throws IllegalEngineTransitionError on an illegal move. */
  transition(to: EngineState): EngineState {
    if (!canTransition(this.current, to)) {
      throw new IllegalEngineTransitionError(this.current, to);
    }
    const previous = this.current;
    this.current = to;
    if (previous !== to) {
      for (const listener of [...this.listeners]) listener(to, previous);
    }
    return this.current;
  }

  /**
   * Non-throwing variant for native-event ingestion: a stale or duplicated
   * native event must never crash the JS layer. Returns false if rejected,
   * in which case the caller should re-probe rather than trust either side.
   */
  tryTransition(to: EngineState): boolean {
    try {
      this.transition(to);
      return true;
    } catch {
      return false;
    }
  }

  /** Hard reset, e.g. after `probe()` reclassifies the device. */
  reset(to: EngineState): void {
    const previous = this.current;
    this.current = to;
    if (previous !== to) {
      for (const listener of [...this.listeners]) listener(to, previous);
    }
  }
}

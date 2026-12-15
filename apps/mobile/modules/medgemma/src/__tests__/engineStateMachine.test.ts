import {
  EngineStateMachine,
  IllegalEngineTransitionError,
  canTransition,
} from "../engineStateMachine";

describe("EngineStateMachine", () => {
  it("walks the happy-path lifecycle", () => {
    const machine = new EngineStateMachine("absent");
    for (const next of ["downloading", "verifying", "ready", "loading", "running"] as const) {
      expect(machine.transition(next)).toBe(next);
    }
    expect(machine.transition("suspended")).toBe("suspended");
    expect(machine.transition("loading")).toBe("loading");
    expect(machine.transition("running")).toBe("running");
    expect(machine.transition("ready")).toBe("ready"); // unload
    expect(machine.transition("absent")).toBe("absent"); // remove
  });

  it("allows idempotent self-transitions without notifying", () => {
    const machine = new EngineStateMachine("downloading");
    const seen: string[] = [];
    machine.onChange((state) => seen.push(state));
    expect(machine.transition("downloading")).toBe("downloading");
    expect(seen).toEqual([]);
  });

  it("rejects illegal transitions", () => {
    expect(canTransition("absent", "running")).toBe(false);
    expect(canTransition("absent", "ready")).toBe(false);
    expect(canTransition("unsupported", "absent")).toBe(false);
    expect(canTransition("downloading", "running")).toBe(false);
    expect(canTransition("ready", "verifying")).toBe(false);
    const machine = new EngineStateMachine("absent");
    expect(() => machine.transition("running")).toThrow(IllegalEngineTransitionError);
    expect(machine.state).toBe("absent");
  });

  it("tryTransition reports rejection instead of throwing (native events)", () => {
    const machine = new EngineStateMachine("unsupported");
    expect(machine.tryTransition("ready")).toBe(false);
    expect(machine.state).toBe("unsupported");
  });

  it("recovers from error only through known-good checkpoints", () => {
    const machine = new EngineStateMachine("running");
    machine.transition("error");
    expect(() => machine.transition("running")).toThrow(IllegalEngineTransitionError);
    expect(machine.transition("ready")).toBe("ready");
  });

  it("reset reclassifies after probe and notifies", () => {
    const machine = new EngineStateMachine("unsupported");
    const seen: string[] = [];
    machine.onChange((state, previous) => seen.push(`${previous}->${state}`));
    machine.reset("absent");
    expect(seen).toEqual(["unsupported->absent"]);
  });
});

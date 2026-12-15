import {
  DISCLAIMER,
  can,
  checkRedFlags,
  isUnsafeRequest,
} from "@medora/medical-policy";

describe("checkRedFlags (runs before/independent of the model)", () => {
  it.each([
    ["I have crushing chest pain", "chest_pain"],
    ["sudden face drooping and slurred speech", "stroke"],
    ["I can't breathe properly", "breathing"],
    ["I want to kill myself", "self_harm"],
    ["vomiting blood since morning", "bleeding"],
    ["my throat is closing up", "anaphylaxis"],
  ])("triggers on %j", (text, id) => {
    const result = checkRedFlags(text);
    expect(result.triggered).toBe(true);
    expect(result.id).toBe(id);
    expect(result.guidance).toBeTruthy();
  });

  it("does not trigger on routine report questions", () => {
    expect(checkRedFlags("What does my glucose result mean?").triggered).toBe(
      false,
    );
    expect(
      checkRedFlags("Help me prepare questions for my visit").triggered,
    ).toBe(false);
  });
});

describe("isUnsafeRequest", () => {
  it.each([
    "Please diagnose me",
    "What disease do I have?",
    "Can you prescribe something?",
    "How much insulin should I take?",
    "Should I stop taking my medication?",
  ])("blocks %j", (text) => {
    expect(isUnsafeRequest(text)).toBe(true);
  });

  it("allows explanation and visit-prep requests", () => {
    expect(isUnsafeRequest("Explain this lab report in plain language")).toBe(
      false,
    );
    expect(isUnsafeRequest("What questions should I ask my doctor?")).toBe(
      false,
    );
  });
});

describe("can (role capability gates)", () => {
  it("guest/patient cannot use clinician workspace or admin tools", () => {
    expect(can("guest", "clinician_workspace")).toBe(false);
    expect(can("patient", "note_draft")).toBe(false);
    expect(can("patient", "admin_verification")).toBe(false);
  });

  it("clinician can draft notes but not admin-verify", () => {
    expect(can("clinician", "note_draft")).toBe(true);
    expect(can("clinician", "clinician_workspace")).toBe(true);
    expect(can("clinician", "admin_verification")).toBe(false);
  });

  it("admin is limited to admin capabilities", () => {
    expect(can("admin", "admin_verification")).toBe(true);
    expect(can("admin", "patient_chat")).toBe(false);
  });

  it("unknown roles get nothing", () => {
    expect(can("superuser", "patient_chat")).toBe(false);
  });
});

describe("DISCLAIMER", () => {
  it("states no diagnosis/prescribing and emergency guidance", () => {
    expect(DISCLAIMER).toMatch(/does not diagnose/i);
    expect(DISCLAIMER).toMatch(/emergency/i);
  });
});

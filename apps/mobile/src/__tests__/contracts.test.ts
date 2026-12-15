import { flagObservation, parseAiOutput } from "@medora/contracts";

describe("flagObservation (deterministic range check)", () => {
  it("flags below / within / above against the printed range", () => {
    const base = { unit: "mg/dL", referenceLow: 70, referenceHigh: 99 };
    expect(flagObservation({ ...base, value: 60 })).toBe("below");
    expect(flagObservation({ ...base, value: 85 })).toBe("within");
    expect(flagObservation({ ...base, value: 140 })).toBe("above");
    expect(flagObservation({ ...base, value: 70 })).toBe("within");
    expect(flagObservation({ ...base, value: 99 })).toBe("within");
  });

  it("returns unknown when no range is printed — never infers one", () => {
    expect(flagObservation({ value: 85, unit: "mg/dL" })).toBe("unknown");
  });

  it("returns unknown on unit mismatch", () => {
    expect(
      flagObservation(
        { value: 5, unit: "mmol/L", referenceLow: 70, referenceHigh: 99 },
        "mg/dL",
      ),
    ).toBe("unknown");
  });

  it("supports one-sided ranges", () => {
    expect(
      flagObservation({ value: 250, unit: "mg/dL", referenceHigh: 200 }),
    ).toBe("above");
    expect(
      flagObservation({ value: 30, unit: "ng/mL", referenceLow: 30 }),
    ).toBe("within");
  });
});

describe("parseAiOutput (structured output validation)", () => {
  it("accepts a valid explanation", () => {
    const out = parseAiOutput(
      JSON.stringify({
        kind: "explanation",
        summary: "Glucose was within the printed range.",
        sourceIds: ["doc-1"],
        limitations: [],
        reviewRequired: false,
        items: [{ title: "Glucose", body: "Within range.", sourceIds: ["doc-1"] }],
      }),
    );
    expect(out.kind).toBe("explanation");
  });

  it("falls back to a safe abstention on malformed JSON", () => {
    const out = parseAiOutput("not json at all");
    expect(out.kind).toBe("abstention");
    expect(out.reviewRequired).toBe(true);
    expect(out.items).toEqual([]);
  });

  it("falls back to abstention on schema-invalid JSON (no partial tables)", () => {
    const out = parseAiOutput(
      JSON.stringify({ kind: "lab_table", summary: "x", items: [{ name: "Glucose" }] }),
    );
    expect(out.kind).toBe("abstention");
  });
});

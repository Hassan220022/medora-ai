import {
  detectMimeFromMagic,
  parseLabText,
} from "../ai/documentPipeline";

/**
 * Pure-logic tests for the document pipeline (A2). Synthetic lab text only.
 * Extracted candidates are UNCONFIRMED until the user confirms them —
 * parseLabText must never present values as verified.
 */
describe("parseLabText", () => {
  const text = [
    "Synthetic Lab Report",
    "Glucose 95 mg/dL 70-99",
    "Hemoglobin 13.5 g/dL 12.0-15.5",
    "Sodium 140 mmol/L 136-145",
  ].join("\n");

  it("extracts name/value/unit candidates from lab lines", () => {
    const candidates = parseLabText(text);
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    const glucose = candidates.find((c) => /glucose/i.test(c.name));
    expect(glucose).toBeDefined();
    expect(glucose?.value).toBe(95);
    expect(glucose?.unit).toMatch(/mg\/dL/i);
  });

  it("captures printed reference ranges when present", () => {
    const candidates = parseLabText(text);
    const glucose = candidates.find((c) => /glucose/i.test(c.name));
    expect(glucose?.referenceLow).toBe(70);
    expect(glucose?.referenceHigh).toBe(99);
  });

  it("returns no candidates for prose without lab values", () => {
    expect(parseLabText("Dear patient, please return in two weeks.")).toEqual(
      [],
    );
    expect(parseLabText("")).toEqual([]);
  });
});

describe("detectMimeFromMagic", () => {
  it("detects PDF from %PDF magic bytes", () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    expect(String(detectMimeFromMagic(bytes))).toMatch(/pdf/i);
  });

  it("detects PNG from its signature", () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(String(detectMimeFromMagic(bytes))).toMatch(/png/i);
  });

  it("detects JPEG from FF D8 FF", () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(String(detectMimeFromMagic(bytes))).toMatch(/jpe?g/i);
  });

  it("does not claim a known type for unknown bytes", () => {
    const result = detectMimeFromMagic(new Uint8Array([0x00, 0x01, 0x02, 0x03]));
    expect(
      result === null ||
        result === undefined ||
        String(result).includes("octet-stream"),
    ).toBe(true);
  });
});

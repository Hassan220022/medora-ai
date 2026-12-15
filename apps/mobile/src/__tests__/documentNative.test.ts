/**
 * Document pipeline tests against a mocked native `DocumentProcessing`
 * module, through Team B's bridge wrapper
 * (modules/document-processing/src/index.ts).
 *
 * The mock speaks the ACTUAL native contract: `recognizeText(imagePath,
 * language, page)` positionally, `extractPdfText(pdfPath) ->
 * PdfExtractResult`, `renderPdfPage(pdfPath, page, outputPath,
 * maxPixels)`, `preprocessImage(inputPath, outputPath, maxDimension)`.
 * There is no `ocrImage` and no options-object native call.
 */

const mockDocNative = {
  isAvailable: jest.fn(() => true),
  getCapabilities: jest.fn(async () => ({
    platform: "android",
    ocrEngine: "android_mlkit_latin",
    ocrLanguages: ["en"],
    arabicOcrSupported: false,
    pdfTextExtractionSupported: false,
    visionKitAvailable: false,
    audioSampleRate: 16000,
    maxAudioDurationMs: 30000,
  })),
  recognizeText: jest.fn(),
  extractPdfText: jest.fn(),
  renderPdfPage: jest.fn(),
  preprocessImage: jest.fn(),
  startAudioRecording: jest.fn(async () => undefined),
  stopAudioRecording: jest.fn(),
  cancelAudioRecording: jest.fn(async () => undefined),
};

jest.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: jest.fn((name: string) =>
    name === "DocumentProcessing" ? mockDocNative : null,
  ),
}));

const mockFs = {
  cacheDirectory: "file:///mock-cache/",
  documentDirectory: "file:///mock-documents/",
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  makeDirectoryAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
  readAsStringAsync: jest.fn(async () => ""),
  EncodingType: { UTF8: "utf8", Base64: "base64" },
};
jest.mock("expo-file-system/legacy", () => mockFs);

const mockRepositories = {
  insertDocument: jest.fn(async () => undefined),
  insertObservations: jest.fn(async () => undefined),
  listObservationsForDocument: jest.fn(async () => []),
  confirmObservation: jest.fn(async () => null),
  updateDocumentState: jest.fn(async () => undefined),
};
let mockIdCounter = 0;
jest.mock("../db/repositories", () => ({
  newId: jest.fn(
    () =>
      `123e4567-e89b-42d3-a456-${String(++mockIdCounter).padStart(12, "0")}`,
  ),
  nowIso: jest.fn(() => "2026-12-15T00:00:00.000Z"),
  repositories: mockRepositories,
}));

const mockVault = {
  vaultImportFile: jest.fn(async () => ({
    vaultPath: "/vault/doc-1/report.pdf.enc",
    sha256: "b".repeat(64),
    bytes: 2048,
  })),
  vaultDelete: jest.fn(async () => undefined),
  vaultReadText: jest.fn(async () => null),
};
jest.mock("../security/vault", () => mockVault);

// Required (not imported) so the mock factories above are initialized
// before documentPipeline loads its mocked dependencies.
const { importDocument, isOcrAvailable, resetDocumentProcessingCache } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see comment above: mocks must initialize before documentPipeline loads
  require("../ai/documentPipeline") as typeof import("../ai/documentPipeline");

function ocrResult(text: string, page = 0) {
  return {
    pages: [
      {
        page,
        width: 2480,
        height: 3508,
        text,
        blocks: [
          {
            text,
            bbox: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 },
            confidence: 0.95,
            lines: [
              {
                text,
                bbox: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 },
                confidence: 0.95,
              },
            ],
          },
        ],
      },
    ],
    language: "en",
    engine: "android_mlkit_latin",
    arabicUnsupported: false,
    warnings: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDocNative.isAvailable.mockReturnValue(true);
  mockVault.vaultImportFile.mockResolvedValue({
    vaultPath: "/vault/doc-1/report.pdf.enc",
    sha256: "b".repeat(64),
    bytes: 2048,
  });
  resetDocumentProcessingCache();
});

describe("isOcrAvailable", () => {
  it("reflects the native module's isAvailable()", () => {
    expect(isOcrAvailable()).toBe(true);
    mockDocNative.isAvailable.mockReturnValue(false);
    expect(isOcrAvailable()).toBe(false);
  });
});

describe("image import OCR", () => {
  it("preprocesses, then calls native recognizeText(imagePath, language, page)", async () => {
    mockDocNative.preprocessImage.mockResolvedValue({
      outputPath: "/mock-cache/medora-ocr/preprocessed.jpg",
      width: 2000,
      height: 2800,
      bytes: 500_000,
      exifStripped: true,
      orientationApplied: true,
    });
    mockDocNative.recognizeText.mockResolvedValue(
      ocrResult("Glucose 95 mg/dL 70-99"),
    );

    const result = await importDocument({
      uri: "file:///sandbox/cache/scan.jpg",
      name: "scan.jpg",
      mimeType: "image/jpeg",
      size: 1024,
      patientScope: "patient-1",
      kind: "lab_report",
    });

    expect(result.ocrAvailable).toBe(true);
    // Encrypted vault copy cannot be read natively: the sandbox source
    // file is preprocessed instead.
    expect(mockDocNative.preprocessImage).toHaveBeenCalledWith(
      "/sandbox/cache/scan.jpg",
      expect.stringContaining("preprocessed.jpg"),
      4096,
    );
    expect(mockDocNative.recognizeText).toHaveBeenCalledWith(
      "/mock-cache/medora-ocr/preprocessed.jpg",
      "en",
      0,
    );
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      name: "Glucose",
      value: 95,
      unit: "mg/dL",
    });
    // Candidate persists unconfirmed, with the OCR line's source span.
    const observations = (mockRepositories.insertObservations.mock.calls as unknown[][])[0][0] as {
      validationState: string;
      sourceSpan?: { page: number; x: number; text: string };
    }[];
    expect(observations[0].validationState).toBe("unconfirmed");
    expect(observations[0].sourceSpan).toMatchObject({
      page: 0,
      x: 0.1,
      text: "Glucose 95 mg/dL 70-99",
    });
    // Preprocessed temp image (document content) is deleted after OCR.
    expect(mockFs.deleteAsync).toHaveBeenCalledWith(
      expect.stringContaining("preprocessed.jpg"),
      { idempotent: true },
    );
  });

  it("reports ocrAvailable=false and invents nothing when Arabic OCR is unsupported", async () => {
    mockDocNative.preprocessImage.mockRejectedValue(
      Object.assign(new Error("unsupported"), { code: "unsupported" }),
    );
    mockDocNative.recognizeText.mockResolvedValue({
      pages: [],
      language: "ar",
      engine: "android_mlkit_latin",
      arabicUnsupported: true,
      warnings: ["arabic_unsupported"],
    });

    const result = await importDocument({
      uri: "file:///sandbox/cache/scan.jpg",
      name: "scan.jpg",
      mimeType: "image/jpeg",
      size: 1024,
      patientScope: "patient-1",
      kind: "lab_report",
      language: "ar",
    });

    expect(mockDocNative.recognizeText).toHaveBeenCalledWith(
      "/sandbox/cache/scan.jpg",
      "ar",
      0,
    );
    expect(result.ocrAvailable).toBe(false);
    expect(result.candidates).toEqual([]);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0].ocrText).toBeUndefined();
    expect(result.document.extractionState).toBe("pending");
  });
});

describe("PDF import", () => {
  it("uses the text layer when present, with line source spans", async () => {
    mockDocNative.extractPdfText.mockResolvedValue({
      pageCount: 1,
      textExtractionSupported: true,
      warnings: [],
      pages: [
        {
          page: 0,
          width: 595,
          height: 842,
          text: "Sodium 140 mmol/L 136-145",
          hasText: true,
          needsOcr: false,
          lines: [
            {
              text: "Sodium 140 mmol/L 136-145",
              bbox: { x: 0.1, y: 0.3, width: 0.7, height: 0.04 },
              confidence: null,
            },
          ],
        },
      ],
    });

    const result = await importDocument({
      uri: "file:///sandbox/cache/report.pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      size: 4096,
      patientScope: "patient-1",
      kind: "lab_report",
    });

    expect(mockDocNative.extractPdfText).toHaveBeenCalledWith(
      "/sandbox/cache/report.pdf",
    );
    expect(mockDocNative.renderPdfPage).not.toHaveBeenCalled();
    expect(result.ocrAvailable).toBe(true);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ name: "Sodium", value: 140 });
    expect(result.pages[0]).toMatchObject({ width: 595, height: 842 });
  });

  it("renders and OCRs pages that need OCR (scanned / Android), deleting the PNG", async () => {
    mockDocNative.extractPdfText.mockResolvedValue({
      pageCount: 2,
      textExtractionSupported: false,
      warnings: [],
      pages: [
        { page: 0, width: 595, height: 842, text: "", hasText: false, needsOcr: true, lines: [] },
        { page: 1, width: 595, height: 842, text: "", hasText: false, needsOcr: true, lines: [] },
      ],
    });
    mockDocNative.renderPdfPage.mockImplementation(
      async (_pdf: string, page: number, outputPath: string) => ({
        outputPath,
        page,
        width: 2480,
        height: 3508,
        bytes: 900_000,
      }),
    );
    mockDocNative.recognizeText.mockImplementation(
      async (_path: string, _language: string, page: number) =>
        ocrResult(
          page === 0 ? "Glucose 95 mg/dL 70-99" : "Sodium 140 mmol/L 136-145",
          page,
        ),
    );

    const result = await importDocument({
      uri: "file:///sandbox/cache/report.pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      size: 4096,
      patientScope: "patient-1",
      kind: "lab_report",
    });

    expect(mockDocNative.renderPdfPage).toHaveBeenCalledTimes(2);
    expect(mockDocNative.renderPdfPage).toHaveBeenCalledWith(
      "/sandbox/cache/report.pdf",
      0,
      expect.stringContaining("page-0.png"),
      12_000_000,
    );
    expect(mockDocNative.recognizeText).toHaveBeenCalledWith(
      expect.stringContaining("page-1.png"),
      "en",
      1,
    );
    expect(result.ocrAvailable).toBe(true);
    expect(result.pages.map((p) => p.pageIndex)).toEqual([0, 1]);
    expect(result.candidates.map((c) => c.name)).toEqual(["Glucose", "Sodium"]);
    expect(mockFs.deleteAsync).toHaveBeenCalledWith(
      expect.stringContaining("page-0.png"),
      { idempotent: true },
    );
    expect(mockFs.deleteAsync).toHaveBeenCalledWith(
      expect.stringContaining("page-1.png"),
      { idempotent: true },
    );
  });

  it("imports as pending for manual entry when extraction fails, without losing the document", async () => {
    mockDocNative.extractPdfText.mockRejectedValue(
      Object.assign(new Error("corrupt"), { code: "corrupt_document" }),
    );

    const result = await importDocument({
      uri: "file:///sandbox/cache/report.pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      size: 4096,
      patientScope: "patient-1",
      kind: "lab_report",
    });

    expect(result.ocrAvailable).toBe(false);
    expect(result.candidates).toEqual([]);
    expect(result.document.extractionState).toBe("pending");
    expect(mockRepositories.insertDocument).toHaveBeenCalled();
    expect(mockVault.vaultDelete).not.toHaveBeenCalled();
  });

  it("rejects the import and removes the vault copy when the PDF has too many pages", async () => {
    mockDocNative.extractPdfText.mockRejectedValue(
      Object.assign(new Error("too many"), { code: "too_many_pages" }),
    );

    await expect(
      importDocument({
        uri: "file:///sandbox/cache/report.pdf",
        name: "report.pdf",
        mimeType: "application/pdf",
        size: 4096,
        patientScope: "patient-1",
        kind: "lab_report",
      }),
    ).rejects.toThrow();
    expect(mockVault.vaultDelete).toHaveBeenCalledWith(
      "/vault/doc-1/report.pdf.enc",
    );
    expect(mockRepositories.insertDocument).not.toHaveBeenCalled();
  });
});

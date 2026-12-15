import { EngineError, isEngineErrorCode, mapNativeError } from "../errors";

describe("mapNativeError", () => {
  it("passes typed EngineErrors through", () => {
    const error = new EngineError("low_storage");
    expect(mapNativeError(error)).toBe(error);
  });

  it("maps native rejections carrying a known code", () => {
    const mapped = mapNativeError({ code: "integrity_failure", message: "sha mismatch" });
    expect(mapped).toBeInstanceOf(EngineError);
    expect(mapped.code).toBe("integrity_failure");
  });

  it("maps code-prefixed messages and drops the native suffix", () => {
    const mapped = mapNativeError(new Error("offline_asset_unavailable: /private/path/model.litertlm"));
    expect(mapped.code).toBe("offline_asset_unavailable");
    expect(mapped.message).not.toContain("/private/path");
  });

  it("falls back to runtime_failure for unknown failures", () => {
    expect(mapNativeError(new Error("boom")).code).toBe("runtime_failure");
    expect(mapNativeError("nope").code).toBe("runtime_failure");
    expect(mapNativeError(null).code).toBe("runtime_failure");
    expect(mapNativeError({ code: "E_UNKNOWN" }).code).toBe("runtime_failure");
  });

  it("recognises exactly the contract error codes", () => {
    expect(isEngineErrorCode("license_not_accepted")).toBe(true);
    expect(isEngineErrorCode("cancelled")).toBe(true);
    expect(isEngineErrorCode("cloud_fallback")).toBe(false);
    expect(isEngineErrorCode(42)).toBe(false);
  });
});

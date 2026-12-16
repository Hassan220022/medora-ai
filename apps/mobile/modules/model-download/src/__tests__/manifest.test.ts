// Jest globals (describe/expect/it) — unified runner, see jest.config.js.

import {
  canonicalizeManifestForSigning,
  compareSemver,
  isPlaceholderReleaseKey,
  EMBEDDED_RELEASE_PUBLIC_KEY_BASE64,
  validateManifest,
  verifyManifest,
} from "../manifest";
import type { ModelManifest } from "../types";

const HEX = "a".repeat(64);
const SIGNATURE = Buffer.alloc(64, 7).toString("base64");

function validManifest(overrides: Partial<ModelManifest> = {}): ModelManifest {
  return {
    modelId: "medgemma-1.5-4b-it",
    revision: "2026-12-01",
    runtimeMinVersion: "0.20.1",
    downloadBytes: 300,
    sha256: HEX,
    chunks: [
      { index: 0, bytes: 100, sha256: "b".repeat(64), url: "https://cdn.example.com/m/chunk-0" },
      { index: 1, bytes: 200, sha256: "c".repeat(64), url: "https://cdn.example.com/m/chunk-1" },
    ],
    licenseNotice: "HAI-DEF terms apply.",
    policyVersion: "2026.12.1",
    supportedFeatures: ["text", "vision"],
    signedAt: "2026-12-01T00:00:00.000Z",
    signature: SIGNATURE,
    revoked: false,
    ...overrides,
  };
}

const NOW = Date.parse("2026-12-15T00:00:00.000Z");

describe("validateManifest", () => {
  it("accepts a valid manifest and normalizes order and hash case", () => {
    const manifest = validManifest({
      sha256: HEX.toUpperCase(),
      chunks: [...validManifest().chunks].reverse(),
    });
    const result = validateManifest(manifest, { nowMs: NOW });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.chunks.map((c) => c.index)).toEqual([0, 1]);
      expect(result.manifest.sha256).toBe(HEX);
    }
  });

  it("rejects non-contiguous and duplicate chunk indexes", () => {
    const gap = validManifest({
      chunks: [
        { index: 0, bytes: 100, sha256: HEX, url: "https://x.example/0" },
        { index: 2, bytes: 200, sha256: HEX, url: "https://x.example/2" },
      ],
    });
    // index 2 is out of range for a 2-chunk manifest
    expect(validateManifest(gap, { nowMs: NOW }).ok).toBe(false);

    const duplicate = validManifest({
      chunks: [
        { index: 0, bytes: 100, sha256: HEX, url: "https://x.example/0" },
        { index: 0, bytes: 200, sha256: HEX, url: "https://x.example/1" },
      ],
    });
    const result = validateManifest(duplicate, { nowMs: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes("Duplicate"))).toBe(true);
    }
  });

  it("rejects chunk bytes that do not sum to downloadBytes", () => {
    const result = validateManifest(validManifest({ downloadBytes: 301 }), {
      nowMs: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].code).toBe("integrity_failure");
    }
  });

  it("rejects bad hashes, non-https URLs, and credentialed URLs", () => {
    const badHash = validateManifest(validManifest({ sha256: "xyz" }), { nowMs: NOW });
    expect(badHash.ok).toBe(false);

    const http = validManifest({
      chunks: [
        { index: 0, bytes: 300, sha256: HEX, url: "http://x.example/0" },
      ],
    });
    expect(validateManifest(http, { nowMs: NOW }).ok).toBe(false);

    const credentialed = validManifest({
      chunks: [
        { index: 0, bytes: 300, sha256: HEX, url: "https://user:pass@x.example/0" },
      ],
    });
    expect(validateManifest(credentialed, { nowMs: NOW }).ok).toBe(false);
  });

  it("enforces the 0.20.1 runtime floor and the installed runtime", () => {
    expect(
      validateManifest(validManifest({ runtimeMinVersion: "0.20.0" }), { nowMs: NOW }).ok,
    ).toBe(false);
    expect(
      validateManifest(validManifest({ runtimeMinVersion: "0.21.0" }), {
        nowMs: NOW,
        runtimeVersion: "0.20.1",
      }).ok,
    ).toBe(false);
    expect(
      validateManifest(validManifest({ runtimeMinVersion: "0.21.0" }), {
        nowMs: NOW,
        runtimeVersion: "0.21.0",
      }).ok,
    ).toBe(true);
  });

  it("rejects revoked manifests unless allowRevoked, and missing features", () => {
    const revoked = validateManifest(validManifest({ revoked: true }), { nowMs: NOW });
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) expect(revoked.errors[0].code).toBe("offline_asset_unavailable");
    expect(
      validateManifest(validManifest({ revoked: true }), {
        nowMs: NOW,
        allowRevoked: true,
      }).ok,
    ).toBe(true);

    const missing = validateManifest(validManifest(), {
      nowMs: NOW,
      requiredFeatures: ["audio"],
    });
    expect(missing.ok).toBe(false);
  });

  it("rejects future signedAt, malformed signature, empty license, path-unsafe ids", () => {
    expect(
      validateManifest(validManifest({ signedAt: "2027-01-01T00:00:00.000Z" }), {
        nowMs: NOW,
      }).ok,
    ).toBe(false);
    expect(
      validateManifest(validManifest({ signature: "AAAA" }), { nowMs: NOW }).ok,
    ).toBe(false);
    expect(
      validateManifest(validManifest({ licenseNotice: "  " }), { nowMs: NOW }).ok,
    ).toBe(false);
    expect(
      validateManifest(validManifest({ modelId: "../escape" }), { nowMs: NOW }).ok,
    ).toBe(false);
    expect(validateManifest(null).ok).toBe(false);
    expect(validateManifest("manifest").ok).toBe(false);
  });

  it("warns on oversized chunks without rejecting", () => {
    const big = 300 * 1024 * 1024;
    const result = validateManifest(
      validManifest({
        downloadBytes: big,
        chunks: [{ index: 0, bytes: big, sha256: HEX, url: "https://x.example/0" }],
      }),
      { nowMs: NOW },
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("compareSemver", () => {
  it("orders releases and prereleases", () => {
    expect(compareSemver("0.20.1", "0.20.1")).toBe(0);
    expect(compareSemver("0.20.0", "0.20.1")).toBe(-1);
    expect(compareSemver("1.0.0", "0.99.99")).toBe(1);
    expect(compareSemver("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareSemver("1.0.0-rc.2", "1.0.0-rc.10")).toBe(-1);
    expect(() => compareSemver("latest", "1.0.0")).toThrow();
  });
});

describe("canonicalizeManifestForSigning", () => {
  it("is deterministic regardless of key, chunk, and feature order", () => {
    const a = validManifest();
    const b: ModelManifest = {
      ...validManifest(),
      supportedFeatures: ["vision", "text"],
      chunks: [...validManifest().chunks].reverse(),
      sha256: HEX.toUpperCase(),
    };
    expect(canonicalizeManifestForSigning(a)).toBe(
      canonicalizeManifestForSigning(b),
    );
  });

  it("excludes the signature and changes when any signed field changes", () => {
    const a = canonicalizeManifestForSigning(validManifest());
    expect(a).not.toContain(SIGNATURE);
    expect(a).not.toContain('"signature"');
    const b = canonicalizeManifestForSigning(
      validManifest({ revision: "2026-12-02" }),
    );
    expect(b).not.toBe(a);
    // Keys are sorted: chunks comes before downloadBytes, etc.
    expect(a.indexOf('"chunks"')).toBeLessThan(a.indexOf('"downloadBytes"'));
    expect(a.indexOf('"downloadBytes"')).toBeLessThan(a.indexOf('"modelId"'));
  });
});

describe("verifyManifest", () => {
  it("passes the canonical payload to the verifier and accepts true", async () => {
    const seen: string[] = [];
    const manifest = await verifyManifest(
      validManifest(),
      {
        verifySignature: async (canonical, signature) => {
          seen.push(canonical);
          expect(signature).toBe(SIGNATURE);
          return true;
        },
      },
      { nowMs: NOW },
    );
    expect(manifest.modelId).toBe("medgemma-1.5-4b-it");
    expect(seen[0]).toBe(canonicalizeManifestForSigning(validManifest()));
  });

  it("fails closed on a false verdict and on verifier errors", async () => {
    await expect(
      verifyManifest(validManifest(), { verifySignature: async () => false }, { nowMs: NOW }),
    ).rejects.toMatchObject({ code: "integrity_failure" });
    await expect(
      verifyManifest(
        validManifest(),
        {
          verifySignature: async () => {
            throw new Error("native missing");
          },
        },
        { nowMs: NOW },
      ),
    ).rejects.toMatchObject({ code: "integrity_failure" });
  });

  it("never calls the verifier for a structurally invalid manifest", async () => {
    let called = false;
    await expect(
      verifyManifest(
        validManifest({ revoked: true }),
        {
          verifySignature: async () => {
            called = true;
            return true;
          },
        },
        { nowMs: NOW },
      ),
    ).rejects.toMatchObject({ code: "offline_asset_unavailable" });
    expect(called).toBe(false);
  });
});

describe("release key", () => {
  it("embeds a 32-byte release key that is not a placeholder", () => {
    expect(isPlaceholderReleaseKey(EMBEDDED_RELEASE_PUBLIC_KEY_BASE64)).toBe(false);
    expect(Buffer.from(EMBEDDED_RELEASE_PUBLIC_KEY_BASE64, "base64").length).toBe(32);
    expect(isPlaceholderReleaseKey(Buffer.alloc(32).toString("base64"))).toBe(false);
  });

  it("still rejects any REPLACE_BEFORE_RELEASE value (fail-closed guard)", () => {
    expect(isPlaceholderReleaseKey("REPLACE_BEFORE_RELEASE:test")).toBe(true);
  });
});

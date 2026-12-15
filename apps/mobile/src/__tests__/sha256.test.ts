import { sha256HexSync } from "../security/sha256";

describe("sha256HexSync (published FIPS 180-4 test vectors)", () => {
  it("hashes the empty string", () => {
    expect(sha256HexSync("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("hashes 'abc'", () => {
    expect(sha256HexSync("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("accepts raw bytes identically to the UTF-8 string", () => {
    const bytes = new Uint8Array([0x61, 0x62, 0x63]); // "abc"
    expect(sha256HexSync(bytes)).toBe(sha256HexSync("abc"));
  });

  it("always returns 64 lowercase hex chars", () => {
    expect(sha256HexSync("Medora synthetic fixture")).toMatch(/^[a-f0-9]{64}$/);
  });
});

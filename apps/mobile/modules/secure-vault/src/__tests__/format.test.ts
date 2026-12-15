import assert from "node:assert/strict";
// Jest global test() — unified runner, see jest.config.js.
import {
  assertChunkLengthPrefix,
  buildChunkAad,
  chunkCountFor,
  chunkPlaintextLength,
  decodeHeader,
  deriveChunkNonce,
  encodeHeader,
  expectedContainerBytes,
  validateContainerLayout,
  VaultFormatError,
  VAULT_CHUNK_SIZE,
  type VaultHeader,
} from "../format.ts";
import { assertVaultId, SecureVaultError } from "../types.ts";

function sampleHeader(plaintextLength: number): VaultHeader {
  return {
    version: 1,
    chunkSize: VAULT_CHUNK_SIZE,
    baseNonce: Uint8Array.from({ length: 12 }, (_, i) => i),
    plaintextLength,
    chunkCount: chunkCountFor(plaintextLength),
    vaultBinding: Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i),
  };
}

test("header round-trips byte-exactly with documented offsets", () => {
  const header = sampleHeader(2 * VAULT_CHUNK_SIZE + 5);
  const bytes = encodeHeader(header);
  assert.equal(bytes.length, 64);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 8)), "MDVAULT1");
  assert.equal(bytes[8], 1);
  assert.equal(bytes[9], 64);
  assert.equal(new DataView(bytes.buffer).getUint32(12, false), VAULT_CHUNK_SIZE);
  assert.deepEqual([...bytes.subarray(16, 28)], [...header.baseNonce]);
  assert.equal(new DataView(bytes.buffer).getBigUint64(28, false), BigInt(header.plaintextLength));
  assert.equal(new DataView(bytes.buffer).getUint32(36, false), 3);
  assert.deepEqual(decodeHeader(bytes), header);
});

test("empty plaintext is exactly one zero-length final chunk", () => {
  const header = sampleHeader(0);
  assert.equal(header.chunkCount, 1);
  assert.equal(chunkPlaintextLength(header, 0), 0);
  assert.equal(expectedContainerBytes(header), 64 + 4 + 16);
  const layout = validateContainerLayout(header, expectedContainerBytes(header));
  assert.deepEqual(layout, [
    { chunkIndex: 0, recordOffset: 64, ciphertextLength: 0, tagOffset: 68, isFinal: true },
  ]);
});

test("exact chunk multiple has no extra empty chunk", () => {
  const header = sampleHeader(2 * VAULT_CHUNK_SIZE);
  assert.equal(header.chunkCount, 2);
  assert.equal(chunkPlaintextLength(header, 1), VAULT_CHUNK_SIZE);
});

test("decode rejects bad magic, version, flags, chunk size, count mismatch", () => {
  const good = encodeHeader(sampleHeader(10));
  const mutate = (fn: (b: Uint8Array) => void) => {
    const copy = Uint8Array.from(good);
    fn(copy);
    return copy;
  };
  const codeOf = (bytes: Uint8Array) => {
    try {
      decodeHeader(bytes);
    } catch (e) {
      assert.ok(e instanceof VaultFormatError);
      return e.code;
    }
    throw new Error("expected throw");
  };
  assert.equal(codeOf(mutate((b) => (b[0] = 0x58))), "bad_magic");
  assert.equal(codeOf(mutate((b) => (b[8] = 2))), "unsupported_version");
  assert.equal(codeOf(mutate((b) => (b[9] = 32))), "bad_header_length");
  assert.equal(codeOf(mutate((b) => (b[10] = 1))), "nonzero_flags_or_reserved");
  assert.equal(codeOf(mutate((b) => (b[63] = 1))), "nonzero_flags_or_reserved");
  assert.equal(
    codeOf(mutate((b) => new DataView(b.buffer).setUint32(12, 1000, false))),
    "bad_chunk_size",
  );
  assert.equal(
    codeOf(mutate((b) => new DataView(b.buffer).setUint32(36, 7, false))),
    "chunk_count_mismatch",
  );
  assert.equal(codeOf(good.subarray(0, 40)), "truncated");
});

test("layout validation rejects truncation and trailing bytes", () => {
  const header = sampleHeader(VAULT_CHUNK_SIZE + 1);
  const expected = expectedContainerBytes(header);
  assert.throws(
    () => validateContainerLayout(header, expected - 1),
    (e: unknown) => e instanceof VaultFormatError && e.code === "truncated",
  );
  assert.throws(
    () => validateContainerLayout(header, expected + 1),
    (e: unknown) => e instanceof VaultFormatError && e.code === "trailing_bytes",
  );
  const layout = validateContainerLayout(header, expected);
  assert.equal(layout[0].isFinal, false);
  assert.equal(layout[1].ciphertextLength, 1);
  assert.equal(layout[1].recordOffset, 64 + 4 + VAULT_CHUNK_SIZE + 16);
});

test("chunk length prefix must match header expectation", () => {
  const header = sampleHeader(10);
  assertChunkLengthPrefix(header, 0, 10);
  assert.throws(
    () => assertChunkLengthPrefix(header, 0, 9),
    (e: unknown) => e instanceof VaultFormatError && e.code === "chunk_length_mismatch",
  );
});

test("nonce derivation XORs chunk index into last 8 bytes only", () => {
  const base = new Uint8Array(12);
  assert.deepEqual([...deriveChunkNonce(base, 0)], new Array(12).fill(0));
  const n1 = deriveChunkNonce(base, 1);
  assert.equal(n1[11], 1);
  assert.deepEqual([...n1.subarray(0, 11)], new Array(11).fill(0));
  const n256 = deriveChunkNonce(base, 256);
  assert.equal(n256[10], 1);
  assert.equal(n256[11], 0);
  // Distinct indices never collide; input not mutated.
  assert.notDeepEqual(deriveChunkNonce(base, 2), deriveChunkNonce(base, 3));
  assert.deepEqual([...base], new Array(12).fill(0));
});

test("AAD binds header, vaultId, index and final flag", () => {
  const headerBytes = encodeHeader(sampleHeader(10));
  const aad = buildChunkAad(headerBytes, "guest", 0, true);
  assert.equal(aad.length, 64 + 5 + 8 + 1);
  assert.deepEqual([...aad.subarray(0, 64)], [...headerBytes]);
  assert.equal(String.fromCharCode(...aad.subarray(64, 69)), "guest");
  assert.equal(aad[aad.length - 1], 1);
  assert.notDeepEqual(buildChunkAad(headerBytes, "clinician:x", 0, true), aad);
  assert.notDeepEqual(buildChunkAad(headerBytes, "guest", 1, true), aad);
  assert.notDeepEqual(buildChunkAad(headerBytes, "guest", 0, false), aad);
});

test("vaultId validation rejects PHI-shaped ids", () => {
  assert.equal(assertVaultId("guest"), "guest");
  assert.equal(assertVaultId("clinician:9b1d-42"), "clinician:9b1d-42");
  for (const bad of ["John Smith", "patient@example.com", "", "UPPER", "../etc"]) {
    assert.throws(
      () => assertVaultId(bad),
      (e: unknown) => e instanceof SecureVaultError && e.code === "invalid_argument",
    );
  }
});

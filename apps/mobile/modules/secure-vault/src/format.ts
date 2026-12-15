/**
 * MDVAULT1 chunked authenticated-encryption container format — pure TS spec.
 *
 * This file is the byte-exact contract the Swift (CryptoKit) and Kotlin (JCA)
 * implementations must match. It contains NO cryptography: native code owns
 * keys and AES-256-GCM. The pure functions here parse/validate headers, derive
 * per-chunk nonces, and build AAD so the format is unit-testable without a
 * device and so JS can reject malformed containers before invoking native code.
 *
 * Byte layout (all integers big-endian):
 *
 *   Header — exactly 64 bytes:
 *     offset  size  field
 *     0       8     magic, ASCII "MDVAULT1"
 *     8       1     version = 1
 *     9       1     headerLength = 64
 *     10      1     flags, must be 0 in v1
 *     11      1     reserved, must be 0
 *     12      4     chunkSize u32 = 1 MiB (1048576) in v1 writers;
 *                   parsers accept powers of two in [64 KiB, 4 MiB]
 *     16      12    baseNonce, random per file (CSPRNG)
 *     28      8     plaintextLength u64
 *     36      4     chunkCount u32 = ceil(max(1, plaintextLength) / chunkSize)
 *     40      16    vaultBinding = first 16 bytes of SHA-256(UTF-8 vaultId).
 *                   Early wrong-vault detection only; the vaultId itself is
 *                   also bound cryptographically via AAD (below).
 *     56      8     reserved, must be all zero
 *
 *   Then chunkCount chunk records, in order, no padding, no trailing bytes:
 *     0       4     ciphertextLength u32 (= plaintext chunk length; GCM is a
 *                   stream mode). Every chunk except the last is chunkSize;
 *                   the last is plaintextLength - (chunkCount-1)*chunkSize,
 *                   which is 0 only for an empty plaintext (chunkCount = 1).
 *     4       N     ciphertext
 *     4+N     16    GCM authentication tag
 *
 * Per-chunk nonce (12 bytes, never stored):
 *   nonce = baseNonce with its last 8 bytes XORed with chunkIndex as u64 BE.
 *   A fresh random baseNonce per file + unique chunkIndex => unique nonce per
 *   (key, chunk). Re-encrypting a file must generate a new baseNonce.
 *
 * Per-chunk AAD:
 *   header(64) || UTF-8(vaultId) || chunkIndex u64 BE || finalFlag u8 (0|1)
 *   Binding the whole header prevents chunkSize/length/baseNonce tampering;
 *   binding vaultId + index + final flag prevents cross-vault splicing,
 *   reordering, duplication, and truncation-by-dropping-the-tail.
 *
 * Decryption must stream to a temp file in the destination directory, verify
 * every tag, and only rename into place after the final chunk verifies.
 * Partial plaintext must never appear at the destination path.
 */

export const VAULT_MAGIC = "MDVAULT1";
export const VAULT_FORMAT_VERSION = 1;
export const VAULT_HEADER_LENGTH = 64;
export const VAULT_CHUNK_SIZE = 1024 * 1024;
export const VAULT_MIN_CHUNK_SIZE = 64 * 1024;
export const VAULT_MAX_CHUNK_SIZE = 4 * 1024 * 1024;
export const VAULT_NONCE_LENGTH = 12;
export const VAULT_TAG_LENGTH = 16;
export const VAULT_BINDING_LENGTH = 16;
/** Sanity cap: a single vault file may not exceed 512 MiB of plaintext. */
export const VAULT_MAX_PLAINTEXT_BYTES = 512 * 1024 * 1024;

export type VaultFormatErrorCode =
  | "bad_magic"
  | "unsupported_version"
  | "bad_header_length"
  | "nonzero_flags_or_reserved"
  | "bad_chunk_size"
  | "plaintext_too_large"
  | "chunk_count_mismatch"
  | "truncated"
  | "trailing_bytes"
  | "chunk_length_mismatch";

export class VaultFormatError extends Error {
  readonly code: VaultFormatErrorCode;
  constructor(code: VaultFormatErrorCode, message: string) {
    super(message);
    this.name = "VaultFormatError";
    this.code = code;
  }
}

export interface VaultHeader {
  version: number;
  chunkSize: number;
  baseNonce: Uint8Array; // 12 bytes
  plaintextLength: number;
  chunkCount: number;
  vaultBinding: Uint8Array; // 16 bytes
}

export function chunkCountFor(plaintextLength: number, chunkSize = VAULT_CHUNK_SIZE): number {
  assertChunkSize(chunkSize);
  if (!Number.isSafeInteger(plaintextLength) || plaintextLength < 0) {
    throw new VaultFormatError("chunk_count_mismatch", "plaintextLength must be a non-negative integer");
  }
  if (plaintextLength > VAULT_MAX_PLAINTEXT_BYTES) {
    throw new VaultFormatError("plaintext_too_large", "plaintext exceeds 512 MiB vault file cap");
  }
  return Math.max(1, Math.ceil(plaintextLength / chunkSize));
}

export function chunkPlaintextLength(header: VaultHeader, chunkIndex: number): number {
  if (chunkIndex < 0 || chunkIndex >= header.chunkCount) {
    throw new VaultFormatError("chunk_count_mismatch", `chunkIndex ${chunkIndex} out of range`);
  }
  if (chunkIndex < header.chunkCount - 1) return header.chunkSize;
  return header.plaintextLength - (header.chunkCount - 1) * header.chunkSize;
}

export function expectedContainerBytes(header: VaultHeader): number {
  return (
    VAULT_HEADER_LENGTH +
    header.plaintextLength +
    header.chunkCount * (4 + VAULT_TAG_LENGTH)
  );
}

function assertChunkSize(chunkSize: number): void {
  const powerOfTwo = chunkSize > 0 && (chunkSize & (chunkSize - 1)) === 0;
  if (!powerOfTwo || chunkSize < VAULT_MIN_CHUNK_SIZE || chunkSize > VAULT_MAX_CHUNK_SIZE) {
    throw new VaultFormatError(
      "bad_chunk_size",
      `chunkSize must be a power of two in [${VAULT_MIN_CHUNK_SIZE}, ${VAULT_MAX_CHUNK_SIZE}]`,
    );
  }
}

export function encodeHeader(header: VaultHeader): Uint8Array {
  assertChunkSize(header.chunkSize);
  if (header.version !== VAULT_FORMAT_VERSION) {
    throw new VaultFormatError("unsupported_version", `only version ${VAULT_FORMAT_VERSION} can be written`);
  }
  if (header.baseNonce.length !== VAULT_NONCE_LENGTH) {
    throw new VaultFormatError("bad_header_length", "baseNonce must be 12 bytes");
  }
  if (header.vaultBinding.length !== VAULT_BINDING_LENGTH) {
    throw new VaultFormatError("bad_header_length", "vaultBinding must be 16 bytes");
  }
  const expectedChunks = chunkCountFor(header.plaintextLength, header.chunkSize);
  if (header.chunkCount !== expectedChunks) {
    throw new VaultFormatError(
      "chunk_count_mismatch",
      `chunkCount ${header.chunkCount} != expected ${expectedChunks}`,
    );
  }
  const out = new Uint8Array(VAULT_HEADER_LENGTH);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) out[i] = VAULT_MAGIC.charCodeAt(i);
  out[8] = header.version;
  out[9] = VAULT_HEADER_LENGTH;
  out[10] = 0;
  out[11] = 0;
  view.setUint32(12, header.chunkSize, false);
  out.set(header.baseNonce, 16);
  view.setBigUint64(28, BigInt(header.plaintextLength), false);
  view.setUint32(36, header.chunkCount, false);
  out.set(header.vaultBinding, 40);
  // 56..63 reserved zero (Uint8Array is zero-initialised).
  return out;
}

export function decodeHeader(bytes: Uint8Array): VaultHeader {
  if (bytes.length < VAULT_HEADER_LENGTH) {
    throw new VaultFormatError("truncated", "container shorter than 64-byte header");
  }
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (magic !== VAULT_MAGIC) {
    throw new VaultFormatError("bad_magic", "not an MDVAULT1 container");
  }
  const version = bytes[8];
  if (version !== VAULT_FORMAT_VERSION) {
    throw new VaultFormatError("unsupported_version", `unsupported container version ${version}`);
  }
  if (bytes[9] !== VAULT_HEADER_LENGTH) {
    throw new VaultFormatError("bad_header_length", `headerLength must be ${VAULT_HEADER_LENGTH}`);
  }
  if (bytes[10] !== 0 || bytes[11] !== 0 || bytes.subarray(56, 64).some((b) => b !== 0)) {
    throw new VaultFormatError("nonzero_flags_or_reserved", "flags/reserved bytes must be zero in v1");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, VAULT_HEADER_LENGTH);
  const chunkSize = view.getUint32(12, false);
  assertChunkSize(chunkSize);
  const plaintextLengthBig = view.getBigUint64(28, false);
  if (plaintextLengthBig > BigInt(VAULT_MAX_PLAINTEXT_BYTES)) {
    throw new VaultFormatError("plaintext_too_large", "plaintext exceeds 512 MiB vault file cap");
  }
  const plaintextLength = Number(plaintextLengthBig);
  const chunkCount = view.getUint32(36, false);
  const expectedChunks = chunkCountFor(plaintextLength, chunkSize);
  if (chunkCount !== expectedChunks) {
    throw new VaultFormatError(
      "chunk_count_mismatch",
      `chunkCount ${chunkCount} != expected ${expectedChunks}`,
    );
  }
  return {
    version,
    chunkSize,
    baseNonce: Uint8Array.from(bytes.subarray(16, 28)),
    plaintextLength,
    chunkCount,
    vaultBinding: Uint8Array.from(bytes.subarray(40, 56)),
  };
}

/** nonce = baseNonce, last 8 bytes XOR chunkIndex (u64 BE). Returns a copy. */
export function deriveChunkNonce(baseNonce: Uint8Array, chunkIndex: number): Uint8Array {
  if (baseNonce.length !== VAULT_NONCE_LENGTH) {
    throw new VaultFormatError("bad_header_length", "baseNonce must be 12 bytes");
  }
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
    throw new VaultFormatError("chunk_count_mismatch", "chunkIndex must be a non-negative integer");
  }
  const nonce = Uint8Array.from(baseNonce);
  let remaining = BigInt(chunkIndex);
  for (let i = 11; i >= 4; i--) {
    nonce[i] ^= Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return nonce;
}

/** AAD = header(64) || UTF-8(vaultId) || chunkIndex u64 BE || finalFlag u8. */
export function buildChunkAad(
  headerBytes: Uint8Array,
  vaultId: string,
  chunkIndex: number,
  isFinal: boolean,
): Uint8Array {
  if (headerBytes.length !== VAULT_HEADER_LENGTH) {
    throw new VaultFormatError("bad_header_length", "headerBytes must be the 64-byte header");
  }
  const vaultIdBytes = new TextEncoder().encode(vaultId);
  const aad = new Uint8Array(VAULT_HEADER_LENGTH + vaultIdBytes.length + 8 + 1);
  aad.set(headerBytes, 0);
  aad.set(vaultIdBytes, VAULT_HEADER_LENGTH);
  const view = new DataView(aad.buffer);
  view.setBigUint64(VAULT_HEADER_LENGTH + vaultIdBytes.length, BigInt(chunkIndex), false);
  aad[aad.length - 1] = isFinal ? 1 : 0;
  return aad;
}

export interface ChunkRecordLayout {
  chunkIndex: number;
  /** Offset of the 4-byte ciphertextLength prefix. */
  recordOffset: number;
  ciphertextLength: number;
  /** Offset of the 16-byte GCM tag. */
  tagOffset: number;
  isFinal: boolean;
}

/**
 * Validate the full container layout against its total byte length and return
 * each chunk record's offsets. Rejects truncation and trailing bytes; a
 * container whose chunk length prefixes disagree with the header is rejected
 * by native code while streaming (prefixes are not readable from length alone).
 */
export function validateContainerLayout(
  header: VaultHeader,
  totalContainerBytes: number,
): ChunkRecordLayout[] {
  const expected = expectedContainerBytes(header);
  if (totalContainerBytes < expected) {
    throw new VaultFormatError(
      "truncated",
      `container is ${totalContainerBytes} bytes, expected ${expected}`,
    );
  }
  if (totalContainerBytes > expected) {
    throw new VaultFormatError(
      "trailing_bytes",
      `container has ${totalContainerBytes - expected} trailing bytes`,
    );
  }
  const layout: ChunkRecordLayout[] = [];
  let offset = VAULT_HEADER_LENGTH;
  for (let i = 0; i < header.chunkCount; i++) {
    const len = chunkPlaintextLength(header, i);
    layout.push({
      chunkIndex: i,
      recordOffset: offset,
      ciphertextLength: len,
      tagOffset: offset + 4 + len,
      isFinal: i === header.chunkCount - 1,
    });
    offset += 4 + len + VAULT_TAG_LENGTH;
  }
  return layout;
}

/** Validate one chunk record's length prefix against the header's expectation. */
export function assertChunkLengthPrefix(
  header: VaultHeader,
  chunkIndex: number,
  prefixValue: number,
): void {
  const expected = chunkPlaintextLength(header, chunkIndex);
  if (prefixValue !== expected) {
    throw new VaultFormatError(
      "chunk_length_mismatch",
      `chunk ${chunkIndex} length prefix ${prefixValue} != expected ${expected}`,
    );
  }
}

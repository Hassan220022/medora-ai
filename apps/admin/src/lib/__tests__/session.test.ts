import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AdminSession } from "../auth/gate";
import { decodeSession, encodeSession } from "../auth/session";

// encodeSession/decodeSession read ADMIN_SESSION_SECRET at call time.
const SECRET = "test-only-session-secret-with-32-plus-chars";
const OTHER_SECRET = "a-different-test-secret-also-32-plus-chars";

beforeAll(() => {
  process.env.ADMIN_SESSION_SECRET = SECRET;
});

afterEach(() => {
  process.env.ADMIN_SESSION_SECRET = SECRET;
});

function session(overrides: Partial<AdminSession> = {}): AdminSession {
  return {
    subjectId: "admin-1",
    email: "admin@example.invalid",
    name: "Synthetic Admin",
    roles: ["admin"],
    mfa: true,
    expiresAt: 1_700_003_600,
    accessToken: "synthetic-access-token-value",
    ...overrides,
  };
}

describe("encodeSession / decodeSession", () => {
  it("round-trips a session including the access token", () => {
    const original = session();
    expect(decodeSession(encodeSession(original))).toEqual(original);
  });

  it("round-trips a session without an access token", () => {
    const original = session({ accessToken: undefined });
    const decoded = decodeSession(encodeSession(original));
    expect(decoded).not.toBeNull();
    expect(decoded?.subjectId).toBe(original.subjectId);
    expect(decoded?.roles).toEqual(["admin"]);
    expect(decoded?.accessToken).toBeUndefined();
  });

  it("round-trips a dev-bypass session flag", () => {
    const original = session({ devBypass: true, accessToken: undefined });
    expect(decodeSession(encodeSession(original))?.devBypass).toBe(true);
  });

  it("never exposes the access token in plaintext in the cookie value", () => {
    const token = "super-secret-synthetic-token-12345";
    const encoded = encodeSession(session({ accessToken: token }));
    expect(encoded).not.toContain(token);
    // The signed payload is base64url JSON; the token must be encrypted inside
    // it (AES-256-GCM `enc` field), not merely encoded.
    const payload = encoded.split(".")[0] ?? "";
    const payloadJson = Buffer.from(payload, "base64url").toString("utf8");
    expect(payloadJson).not.toContain(token);
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    expect(typeof parsed.enc).toBe("string");
    expect(parsed.accessToken).toBeUndefined();
  });

  it("produces a different cookie value each time (random IV) for the same session", () => {
    const original = session();
    expect(encodeSession(original)).not.toBe(encodeSession(original));
  });

  it("returns null for a tampered signature", () => {
    const encoded = encodeSession(session());
    const [payload, signature] = encoded.split(".");
    const sig = signature ?? "";
    const flipped = sig.endsWith("A") ? sig.slice(0, -1) + "B" : sig.slice(0, -1) + "A";
    expect(decodeSession(`${payload}.${flipped}`)).toBeNull();
  });

  it("returns null for a tampered payload", () => {
    const encoded = encodeSession(session());
    const [payload, signature] = encoded.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ subjectId: "attacker", roles: ["admin"], mfa: true, expiresAt: 9_999_999_999 }),
    ).toString("base64url");
    expect(forgedPayload).not.toBe(payload);
    expect(decodeSession(`${forgedPayload}.${signature}`)).toBeNull();
  });

  it("returns null when decoded with a different secret", () => {
    const encoded = encodeSession(session());
    process.env.ADMIN_SESSION_SECRET = OTHER_SECRET;
    expect(decodeSession(encoded)).toBeNull();
  });

  it("returns null for garbage input", () => {
    expect(decodeSession(undefined)).toBeNull();
    expect(decodeSession("")).toBeNull();
    expect(decodeSession("not-a-session")).toBeNull();
    expect(decodeSession(".")).toBeNull();
    expect(decodeSession("abc.")).toBeNull();
    expect(decodeSession(".abc")).toBeNull();
    expect(decodeSession("!!!.???")).toBeNull();
  });

  it("throws when encoding without a sufficiently long secret", () => {
    process.env.ADMIN_SESSION_SECRET = "too-short";
    expect(() => encodeSession(session())).toThrow(/ADMIN_SESSION_SECRET/);
  });
});

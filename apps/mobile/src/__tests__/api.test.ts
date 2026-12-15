import { isAuthConfigured, signInWithPkce } from "../api/auth";
import { ApiError, api, setApiBaseUrl } from "../api/client";
import { flushOutbox, isOnline, nextBackoffMs } from "../api/sync";
import { useAppStore } from "../state/store";

describe("API client offline honesty", () => {
  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_API_URL;
    setApiBaseUrl(null);
  });

  it("fails closed with ApiError code 'offline' when no API is configured", async () => {
    await expect(api.getMe()).rejects.toMatchObject({
      name: "ApiError",
      code: "offline",
    });
    await expect(api.getModelManifest()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("auth guest mode", () => {
  it("is unconfigured without OIDC env, and sign-in honestly returns false", async () => {
    delete process.env.EXPO_PUBLIC_OIDC_ISSUER;
    delete process.env.EXPO_PUBLIC_OIDC_CLIENT_ID;
    expect(isAuthConfigured()).toBe(false);
    await expect(signInWithPkce()).resolves.toBe(false);
  });
});

describe("sync guards", () => {
  it("isOnline reflects the (mocked) network state", async () => {
    await expect(isOnline()).resolves.toBe(true);
  });

  it("flushOutbox is a no-op in local-only mode (P0 default)", async () => {
    useAppStore.getState().setLocalOnly(true);
    await expect(flushOutbox()).resolves.toEqual({ sent: 0, failed: 0 });
  });

  it("nextBackoffMs grows exponentially and caps at 5 minutes", () => {
    expect(nextBackoffMs(0)).toBe(1_000);
    expect(nextBackoffMs(1)).toBe(2_000);
    expect(nextBackoffMs(3)).toBe(8_000);
    expect(nextBackoffMs(20)).toBe(5 * 60_000);
  });
});

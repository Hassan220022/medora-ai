import { Platform } from "react-native";
import * as AuthSession from "expo-auth-session";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";

/**
 * OIDC authorization-code + PKCE auth (PRD §6).
 *
 * Honest guest mode: when EXPO_PUBLIC_OIDC_ISSUER / _CLIENT_ID are not
 * configured, isAuthConfigured() is false, signInWithPkce() returns false,
 * and the app runs local-only as guest. No fake session is ever created.
 * Provider selection is still pending (PRD §6) — this client is
 * provider-agnostic and discovers endpoints from the issuer.
 *
 * Tokens are stored in expo-secure-store (platform key store) on native.
 * On web SecureStore is unavailable, so tokens are memory-only for the
 * session and are never written to localStorage.
 */

// Required so the auth browser session can complete on web/Android.
try {
  WebBrowser.maybeCompleteAuthSession();
} catch {
  // Non-fatal outside a browser context (tests/SSR).
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  redirectUri?: string;
  scopes: string[];
}

interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  tokenType: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

interface Discovery {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  endSessionEndpoint?: string;
}

const TOKENS_KEY = "medora.oidc.tokens.v1";
const DEFAULT_SCOPES = ["openid", "profile", "email", "offline_access"];

let memoryTokens: StoredTokens | null = null;
let discoveryCache: { issuer: string; discovery: Discovery } | null = null;
let refreshInFlight: Promise<string | null> | null = null;

function extraOidc(): Partial<Record<string, string>> {
  const extra = Constants.expoConfig?.extra as
    | { oidc?: Record<string, string> }
    | undefined;
  return extra?.oidc ?? {};
}

export function getOidcConfig(): OidcConfig | null {
  const extra = extraOidc();
  const issuer = (process.env.EXPO_PUBLIC_OIDC_ISSUER || extra.issuer || "")
    .trim()
    .replace(/\/+$/, "");
  const clientId = (
    process.env.EXPO_PUBLIC_OIDC_CLIENT_ID ||
    extra.clientId ||
    ""
  ).trim();
  if (!issuer || !clientId) return null;
  // HTTPS only, except loopback issuers for local development.
  const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(
    issuer,
  );
  if (!issuer.startsWith("https://") && !isLoopback) return null;
  const redirectUri =
    (process.env.EXPO_PUBLIC_OIDC_REDIRECT_URI || extra.redirectUri || "")
      .trim() || undefined;
  const scopeText = (
    process.env.EXPO_PUBLIC_OIDC_SCOPES ||
    extra.scopes ||
    ""
  ).trim();
  const scopes = scopeText ? scopeText.split(/[\s,]+/).filter(Boolean) : DEFAULT_SCOPES;
  return { issuer, clientId, redirectUri, scopes };
}

export function isAuthConfigured(): boolean {
  return getOidcConfig() !== null;
}

function redirectUriFor(config: OidcConfig): string {
  if (config.redirectUri) return config.redirectUri;
  const scheme =
    (Constants.expoConfig?.scheme as string | undefined) || "medora";
  return AuthSession.makeRedirectUri({ scheme, path: "auth/callback" });
}

async function discover(config: OidcConfig): Promise<Discovery> {
  if (discoveryCache?.issuer === config.issuer) return discoveryCache.discovery;
  const res = await fetch(
    `${config.issuer}/.well-known/openid-configuration`,
    { headers: { Accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`OIDC discovery failed (${res.status})`);
  const doc = (await res.json()) as Record<string, unknown>;
  const authorizationEndpoint = doc.authorization_endpoint;
  const tokenEndpoint = doc.token_endpoint;
  if (
    typeof authorizationEndpoint !== "string" ||
    typeof tokenEndpoint !== "string"
  ) {
    throw new Error("OIDC discovery document is missing required endpoints");
  }
  const discovery: Discovery = {
    authorizationEndpoint,
    tokenEndpoint,
    revocationEndpoint:
      typeof doc.revocation_endpoint === "string"
        ? doc.revocation_endpoint
        : undefined,
    endSessionEndpoint:
      typeof doc.end_session_endpoint === "string"
        ? doc.end_session_endpoint
        : undefined,
  };
  discoveryCache = { issuer: config.issuer, discovery };
  return discovery;
}

async function secureStoreAvailable(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    return await SecureStore.isAvailableAsync();
  } catch {
    return false;
  }
}

async function saveTokens(tokens: StoredTokens): Promise<void> {
  memoryTokens = tokens;
  if (await secureStoreAvailable()) {
    await SecureStore.setItemAsync(TOKENS_KEY, JSON.stringify(tokens));
  }
}

async function loadTokens(): Promise<StoredTokens | null> {
  if (memoryTokens) return memoryTokens;
  try {
    if (await secureStoreAvailable()) {
      const raw = await SecureStore.getItemAsync(TOKENS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredTokens>;
        if (typeof parsed.accessToken === "string") {
          memoryTokens = {
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            idToken: parsed.idToken,
            tokenType: parsed.tokenType ?? "Bearer",
            expiresAt: parsed.expiresAt ?? 0,
          };
          return memoryTokens;
        }
      }
    }
  } catch {
    // Corrupt token blob: treat as signed out.
  }
  return null;
}

async function clearTokens(): Promise<void> {
  memoryTokens = null;
  try {
    if (await secureStoreAvailable()) {
      await SecureStore.deleteItemAsync(TOKENS_KEY);
    }
  } catch {
    // Best-effort; memory copy is already gone.
  }
}

function tokensFromResponse(
  body: Record<string, unknown>,
  previous?: StoredTokens | null,
): StoredTokens {
  const accessToken = body.access_token;
  if (typeof accessToken !== "string" || !accessToken) {
    throw new Error("Token endpoint returned no access token");
  }
  const expiresIn =
    typeof body.expires_in === "number" ? body.expires_in : 3600;
  return {
    accessToken,
    // Refresh-token rotation: store the new refresh token when the provider
    // issues one; keep the previous only if it did not rotate.
    refreshToken:
      typeof body.refresh_token === "string"
        ? body.refresh_token
        : previous?.refreshToken,
    idToken:
      typeof body.id_token === "string" ? body.id_token : previous?.idToken,
    tokenType:
      typeof body.token_type === "string" ? body.token_type : "Bearer",
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

async function postTokenForm(
  tokenEndpoint: string,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const res = await fetch(tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(params).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // Never log token-endpoint bodies; surface only the OAuth error code.
    const code = typeof body.error === "string" ? body.error : `http_${res.status}`;
    throw new Error(`Token request failed: ${code}`);
  }
  return body;
}

/**
 * Run the PKCE sign-in flow. Returns true only when tokens were obtained
 * and stored. Returns false when auth is unconfigured (guest mode), the
 * user cancels, or the provider rejects the flow.
 */
export async function signInWithPkce(): Promise<boolean> {
  const config = getOidcConfig();
  if (!config) return false;
  try {
    const discovery = await discover(config);
    const request = new AuthSession.AuthRequest({
      clientId: config.clientId,
      redirectUri: redirectUriFor(config),
      scopes: config.scopes,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
    });
    // SDK 58 AuthDiscoveryDocument carries only the authorization endpoint;
    // token/revocation endpoints are used directly below.
    const result = await request.promptAsync({
      authorizationEndpoint: discovery.authorizationEndpoint,
    });
    if (result.type !== "success" || !result.params.code) return false;
    const body = await postTokenForm(discovery.tokenEndpoint, {
      grant_type: "authorization_code",
      client_id: config.clientId,
      code: result.params.code,
      redirect_uri: redirectUriFor(config),
      ...(request.codeVerifier
        ? { code_verifier: request.codeVerifier }
        : {}),
    });
    await saveTokens(tokensFromResponse(body));
    return true;
  } catch {
    return false;
  }
}

/**
 * Refresh the access token (rotation-aware). Returns the new access token,
 * or null when unconfigured / no refresh token / provider rejects — in
 * which case stored tokens are cleared so the app falls back to guest.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const config = getOidcConfig();
    const tokens = await loadTokens();
    if (!config || !tokens?.refreshToken) return null;
    try {
      const discovery = await discover(config);
      const body = await postTokenForm(discovery.tokenEndpoint, {
        grant_type: "refresh_token",
        client_id: config.clientId,
        refresh_token: tokens.refreshToken,
      });
      const next = tokensFromResponse(body, tokens);
      await saveTokens(next);
      return next.accessToken;
    } catch {
      await clearTokens();
      return null;
    }
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

/** Current access token, refreshing first if it expires within 60s. */
export async function getAccessToken(): Promise<string | null> {
  const tokens = await loadTokens();
  if (!tokens) return null;
  if (tokens.expiresAt - Date.now() > 60_000) return tokens.accessToken;
  if (tokens.refreshToken) return refreshAccessToken();
  await clearTokens();
  return null;
}

export async function isSignedIn(): Promise<boolean> {
  return (await getAccessToken()) !== null;
}

/**
 * Sign out: best-effort token revocation at the provider, then always
 * clear local tokens. Local records/vault are untouched (separate flow).
 */
export async function signOut(): Promise<void> {
  const config = getOidcConfig();
  const tokens = await loadTokens();
  try {
    if (config && tokens && (tokens.refreshToken || tokens.accessToken)) {
      const discovery = await discover(config);
      if (discovery.revocationEndpoint) {
        const token = tokens.refreshToken ?? tokens.accessToken;
        await fetch(discovery.revocationEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: new URLSearchParams({
            client_id: config.clientId,
            token,
            token_type_hint: tokens.refreshToken
              ? "refresh_token"
              : "access_token",
          }).toString(),
        }).catch(() => undefined);
      }
    }
  } catch {
    // Revocation is best-effort; local sign-out must still happen.
  } finally {
    await clearTokens();
  }
}

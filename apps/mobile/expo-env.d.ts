/// <reference types="expo/types" />

// NOTE: This file should not be edited by hand in a generated project; it is
// committed here because the app was scaffolded manually. Expo regenerates
// the reference above. The env declarations below document the public
// (non-secret) EXPO_PUBLIC_* variables this app reads. Never put secrets in
// EXPO_PUBLIC_* — they are inlined into the JS bundle.

declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_API_URL?: string;
    EXPO_PUBLIC_OIDC_ISSUER?: string;
    EXPO_PUBLIC_OIDC_CLIENT_ID?: string;
    EXPO_PUBLIC_OIDC_REDIRECT_URI?: string;
    EXPO_PUBLIC_OIDC_SCOPES?: string;
    APP_VARIANT?: "development" | "preview" | "production";
  }
}

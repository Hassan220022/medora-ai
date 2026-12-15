/**
 * Types for withMedoraNative.js (CommonJS Expo config plugin).
 * The implementation stays plain JS so Expo can load it without a build
 * step; this declaration file is the typed surface for app config code.
 */

export interface WithMedoraNativeOptions {
  /**
   * iOS Data Protection class. Default: completeUntilFirstUserAuthentication.
   * "none" omits the entitlement (required until the App ID / provisioning
   * profile carries the Data Protection capability).
   */
  dataProtection?: "complete" | "completeUnlessOpen" | "completeUntilFirstUserAuthentication" | "none";
  /** Override any generated Info.plist permission string. */
  infoPlistOverrides?: Record<string, string>;
  /** Patch project.pbxproj with the LiteRTLM SPM package. Default: true. */
  iosSpmPatch?: boolean;
  /** Add google() + exact litertlm-android pin to Gradle. Default: true. */
  androidGradleDependency?: boolean;
  /** Exact LiteRT-LM version for the SPM patch. Default: "0.20.1". */
  liteRtLmVersion?: string;
  /** Downgrade missing expo-sqlite to a no-op (non-medical dev builds only). */
  allowMissingSqlCipher?: boolean;
}

type ExpoConfig = Record<string, unknown> & {
  plugins?: unknown[];
  ios?: Record<string, unknown>;
  android?: Record<string, unknown>;
};

declare function withMedoraNative(
  config: ExpoConfig,
  options?: WithMedoraNativeOptions,
): ExpoConfig;

export default withMedoraNative;

export declare const LITERT_LM_VERSION: string;
export declare const LITERT_LM_SPM_URL: string;
export declare const LITERT_LM_ANDROID_COORDINATE: string;
export declare const IOS_INFO_PLIST_ENTRIES: Readonly<Record<string, string>>;
export declare const ANDROID_PERMISSIONS: readonly string[];
export declare const BACKUP_EXCLUSIONS: readonly (readonly [string, string])[];

export declare function mergeInfoPlist(
  existing: Record<string, string> | undefined,
  overrides?: Record<string, string>,
): Record<string, string>;
export declare function mergeAndroidPermissions(
  existing: string[] | undefined,
): string[];
export declare function buildBackupRulesXml(): string;
export declare function buildDataExtractionRulesXml(): string;
export declare function assertSqlCipher(
  config: ExpoConfig,
  options?: WithMedoraNativeOptions,
): boolean;
export declare function ensureGoogleMaven(gradle: string): string;
export declare function stripLiteRtDependency(gradle: string): string;
export declare function patchPbxprojForLiteRTLM(
  content: string,
  version?: string,
): { content: string; changed: boolean; reason: string };
export declare function validateOptions(
  options?: WithMedoraNativeOptions,
): WithMedoraNativeOptions;

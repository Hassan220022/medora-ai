# apps/mobile/plugins — Medora native config plugins

## withMedoraNative.js

Expo config plugin (CommonJS + `withMedoraNative.d.ts` types; plain JS so
Expo loads it without a build step). Add it to the app config **after**
`expo-sqlite`:

```jsonc
{
  "expo": {
    "plugins": [
      ["expo-sqlite", { "useSQLCipher": true }],
      ["./plugins/withMedoraNative", { "dataProtection": "completeUntilFirstUserAuthentication" }]
    ]
  }
}
```

### What it wires

| Area | Change |
|---|---|
| SQLCipher | Asserts `expo-sqlite` is present with `useSQLCipher: true`; throws with an actionable message otherwise (PRD §5). `allowMissingSqlCipher` downgrades only for non-medical dev builds. |
| iOS Info.plist | `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSMicrophoneUsageDescription`, `NSFaceIDUsageDescription` (override via `infoPlistOverrides`). |
| iOS entitlements | `com.apple.developer.default-data-protection` (default `NSFileProtectionCompleteUntilFirstUserAuthentication`; `dataProtection: "complete"` is stricter — background download/write while locked will fail, choose deliberately). |
| iOS SPM | Patches `ios/*.xcodeproj/project.pbxproj` with the LiteRTLM remote Swift package, exact `0.20.1`, idempotently (`iosSpmPatch: false` to disable). |
| Android permissions | `CAMERA`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC` (model-download foreground service; the service itself is declared by the sibling download module). |
| Android backup | `allowBackup=false`, `fullBackupContent=@xml/medora_backup_rules`, `dataExtractionRules=@xml/medora_data_extraction_rules`; generated XML excludes `file/models/`, `file/vault/`, `file/medora/`, all databases, all shared preferences (wrapped keys), and external storage from cloud backup **and** device transfer. |
| Android Gradle | Ensures `google()` Maven repo and strips any app-level `com.google.ai.edge.litertlm:litertlm-android` dependency: the exact 0.20.1 pin lives only in the medgemma module's `build.gradle` (app-level pin pulled kotlin-stdlib 2.4.0 into `:app` compile and failed `:app:compileDebugKotlin`, EAS a9bcb312). Also sets `android.minSdkVersion=33` via gradle properties (LiteRT-LM library floor; app default 24 fails manifest merger). |

### Options

`dataProtection`, `infoPlistOverrides`, `iosSpmPatch`,
`androidGradleDependency`, `liteRtLmVersion`, `allowMissingSqlCipher` —
see `withMedoraNative.d.ts`.

### Verification limits / device-spike checks

- **SPM linkage**: there are two paths for LiteRTLM on iOS — this plugin's
  pbxproj patch (app target) and `spm_dependency` in
  `modules/medgemma/ios/Medgemma.podspec` (module target). Exactly one
  coherent path must be active; prove on EAS that the LiteRTLM product
  links into the Medgemma module target, open the generated project in
  Xcode, and confirm the package resolves at exact 0.20.1. If pbxproj
  anchors are not found the plugin warns and writes nothing.
- **Data Protection entitlement** requires the capability on the App ID /
  provisioning profile, or signing fails. Enable it in the Apple developer
  portal before release builds; test locked-device behaviour (model
  verification, background download) against the chosen protection class.
- **Backup rules**: verify with `adb shell bmgr` / device-transfer test
  that model, vault, database and preference files are absent from
  backups; confirm the XML paths match where the vault/download modules
  actually write (`filesDir/models`, `filesDir/vault`, `filesDir/medora`).
- **Permissions**: runtime permission flows and Play Console declarations
  for `FOREGROUND_SERVICE_DATA_SYNC` / notifications are app-layer work.

### Tests

`__tests__/withMedoraNative.test.js` covers the pure helpers (plist /
permission merging, backup XML, SQLCipher assertion, Gradle idempotence,
pbxproj patch + idempotence + anchor refusal) under plain Jest/Node —
`@expo/config-plugins` is required lazily and is not needed for tests.

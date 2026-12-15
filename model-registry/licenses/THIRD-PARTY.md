# Third-Party License Inventory

Inventory of third-party components relevant to the model registry and
on-device runtime, with the license position **to be verified against the
actual shipped build at release time**. This file is a checklist, not a
legal determination: versions, linkage (static/dynamic), and distribution
channel change the obligations. CI must generate the authoritative SBOM
and license inventory from the real lockfiles/native builds (PRD
section 8); this file records what to look for and the known gates.

> Verify-at-release rule: for every row, record the exact version shipped,
> where its license text/notice is included in the app, and who verified
> it. A row marked "placeholder" has not been verified against a real
> build yet.

| Component | Used for | License position (placeholder — verify at release) | Notices / actions |
|---|---|---|---|
| MedGemma 2 E4B weights (`.litertlm`) | On-device model | Google HAI-DEF terms + prohibited use policy — **not** a standard open-source license. Redistribution gated; see `HAI-DEF-NOTICE.md`. | Terms acceptance, redistribution verification, required notices, user restrictions. Hard gate before hosting/shipping. |
| LiteRT-LM (`>= 0.20.1`, exact release pinned per build) | On-device inference runtime (Swift `LiteRTLM` SPM package; Android `com.google.ai.edge.litertlm:litertlm-android`) | Placeholder: confirm the exact license of the pinned release and any bundled third-party notices inside the runtime binaries. | Include license/notice texts as required; record exact version in release log and SBOM; no floating versions. |
| Expo / React Native and Expo modules (incl. expo-sqlite, expo-secure-store, expo-file-system) | App framework, native bridge, storage | Placeholder: Expo and React Native are generally MIT-licensed; verify each shipped module and its transitive native dependencies individually. | Generate notices from lockfiles; check native (CocoaPods/Gradle/SPM) transitive licenses, not just npm. |
| ML Kit (bundled text recognition, Android) | On-device OCR | Placeholder: Google ML Kit terms/license for the bundled model and SDK; confirm redistribution inside the app binary and any attribution requirements. Note: bundled Latin recognizer must not be assumed to support Arabic (PRD section 3). | Confirm terms for bundled distribution; include required notices; verify no cloud OCR is enabled in offline mode. |
| Apple Vision / VisionKit / PDFKit (iOS system frameworks) | OCR, scanning, PDF | Apple SDK terms; system frameworks are not redistributed by us. | No bundled license text expected; confirm App Store review/privacy declarations cover their use. |
| SQLCipher (via expo-sqlite `useSQLCipher`) | Encrypted local vault | Placeholder: SQLCipher community edition is BSD-style licensed; verify the exact build/flavor linked (community vs commercial) and that SQLCipher is actually linked, not standard SQLite (PRD section 7). | Include copyright/license notice as required; verify linkage in the release build; record flavor in SBOM. |
| SQLite + FTS5 | Local DB, reference-pack lexical search | SQLite is public domain; verify the amalgamation/build options actually shipped. | No notice strictly required; still list in SBOM for completeness. |
| Zod, Zustand, TanStack Query, React Hook Form, i18next (JS dependencies) | Contracts, state, forms, i18n | Placeholder: generally MIT; verify per package from the lockfile. | Auto-generate JS notices in CI; fail release on unknown licenses. |
| Manrope (typeface) | UI typography | Placeholder: verify the exact font license (SIL OFL expected) and bundling terms. | Include font license with the app; do not modify/redistribute the font standalone. |
| Phosphor-style icons | UI iconography | Placeholder: verify icon set license (MIT expected for Phosphor) for the exact assets used. | Include notice if required; keep icon attribution file current. |

## Release checklist

- [ ] SBOM generated from the actual iOS and Android release builds
      (npm + CocoaPods/SPM + Gradle), not from this table.
- [ ] Every shipped component has: exact version, license identifier,
      notice location in-app, verifier, date.
- [ ] No copyleft or source-disclosure obligation is triggered by the
      chosen linkage/distribution, or it is complied with deliberately.
- [ ] MedGemma row cleared via `HAI-DEF-NOTICE.md` gates (separate from
      open-source inventory).
- [ ] ML Kit and LiteRT-LM Google terms confirmed for the pinned
      versions and distribution model.
- [ ] SQLCipher flavor/linkage verified in the release binary.
- [ ] Store privacy/health declarations consistent with the components
      actually shipped (no cloud OCR/speech in offline mode).

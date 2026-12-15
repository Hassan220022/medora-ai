# Runbook: store submission (App Store + Google Play)

> Owners: release manager, product (metadata), clinical owner (medical claims),
> privacy/legal (labels/declarations). Packs:
> [app-store-pack.md](../compliance/app-store-pack.md),
> [google-play-pack.md](../compliance/google-play-pack.md). Rules change — re-check
> current Apple/Google requirements at submission time (PRD refs [13][14]).

## Preconditions (all must be true)

- [ ] Clinical, legal/regulatory, HAI-DEF license, and privacy gates signed off for launch scope
- [ ] Production build profile: no developer tools, correct bundle IDs/environments, isolated credentials/API origins
- [ ] Privacy policy + terms published at stable URLs (final, counsel-approved — not the drafts)
- [ ] Support URL/contact live; account deletion works in-app; demo/test accounts per role ready
- [ ] Model download consent shows size (~4.69 GB) before download; non-AI mode works without it
- [ ] Arabic metadata/strings enabled only if Arabic evaluation gate passed

## Steps

1. **Freeze:** git revision, SBOM, model hash, evaluation report, changelog.
2. **Build:** EAS production profile for iOS/Android; verify signed installs on real
   devices from the certified list (not only simulator/TestFlight-internal).
3. **Metadata:** listings, screenshots (synthetic data only), permission strings,
   privacy labels/Data Safety exactly matching shipped behavior — no aspirational claims.
4. **Reviewer pack:** demo accounts per role, review notes explaining on-device AI,
   guest mode, verification flow, model download, and how to test offline
   (airplane mode) behavior.
5. **Submit:** `eas submit` or store consoles; staged rollout (Play staged %, App
   Store phased release) with halt criteria from the
   [safety case](../clinical-safety/safety-case.md).
6. **Monitor:** crash-free sessions, install success, safety/privacy reports,
   review feedback; incident owners named for the rollout window.
7. **OTA discipline:** only compatible reviewed JS/assets, signed, runtime-gated;
   native/runtime/model-policy changes go through binary/model release, never OTA
   bypass of review or clinical validation.

## Rejection / rollback

Answer reviewer questions with evidence, not claims; fix metadata/behavior mismatch
at the source. Halt rollout on S3/S4 signals; rollback = previous approved binary/
manifest per [model-release.md](model-release.md) / store mechanisms. Record outcome
and reviewer correspondence in the release record.

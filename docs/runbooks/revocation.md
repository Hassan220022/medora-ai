# Runbook: model / professional / account revocation

> Owners: clinical owner (safety revocation), privacy/security (compromise),
> admin operations (professional status). Related:
> [model release](model-release.md), [incident response](incident-response.md).

## Triggers

Safety defect in a model/reference revision; license withdrawal; signing-key or
bucket compromise; professional misrepresentation; court/regulator order; account
compromise.

## Model/reference revocation steps

1. **Decide + record:** clinical owner (or privacy/security for compromise) records
   reason, affected revisions, severity, and whether in-app AI must hard-stop or may
   degrade to non-AI features. [Hard-stop vs degrade policy: TO APPROVE before launch.]
2. **Publish signed revocation:** manifest with `revoked: true` for the revision,
   signed via approved process; remove/deny chunk downloads for new installs.
3. **App behavior on reconnect:** verify signature, mark revision revoked, stop AI
   features that depend on it, explain plainly, offer approved replacement download
   or non-AI mode. Never silently substitute cloud inference
   ([ADR-0004](../adr/0004-no-cloud-fallback.md)).
4. **Offline risk policy:** devices offline keep the old model until reconnect —
   this residual risk is accepted explicitly in the
   [threat model](../privacy/threat-model.md). Mitigations to approve: manifest
   staleness limit after which AI pauses until refresh [duration TO CONFIRM],
   in-app version display, support/store communications for severe cases.
5. **Communicate:** in-app notice on next launch/connect, support macro, store
   listing note if required, regulator/user notification as counsel directs.
6. **Close out:** incident record, CAPA, regression test, hazard-log update
   ([safety case](../clinical-safety/safety-case.md)).

## Professional / account revocation

1. Admin sets status `revoked` (scoped, audited) in the verification system; API
   denies server operations immediately; refresh tokens revoked at the OIDC provider.
2. Offline clinician access ends per the time-limited authorization expiry; local
   records already on the device cannot be erased remotely or instantly — state this
   in clinician terms and incident comms.
3. Account deletion is separate: [support-and-deletion.md](support-and-deletion.md).

## Drill

Rehearse revocation on staging before first public release and at least per major
model release: publish revoked manifest, verify iOS/Android behavior online and
offline, verify rollback-to-approved path, time the whole flow.

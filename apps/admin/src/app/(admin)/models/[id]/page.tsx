import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Badge,
  Card,
  DefinitionList,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtBytes, fmtDate, shortHash } from "@/lib/format";
import {
  canRevoke,
  canRollout,
  revokeBlockedReason,
  rolloutBlockedReason,
  rolloutStage,
} from "@/lib/model-release";
import type { ModelRelease, Sourced } from "@/lib/types";
import { revokeModelAction, updateRolloutAction } from "../actions";

function urlHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid URL";
  }
}

function truncateSignature(signature: string): string {
  return signature.length > 32 ? `${signature.slice(0, 32)}…` : signature;
}

export default async function ModelDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const session = await requireAdmin("model_release");
  const { id } = await params;
  const { notice, error: paramError } = await searchParams;

  let result: Sourced<ModelRelease | null> | null = null;
  let loadError: string | null = null;
  try {
    result = await adminApi.getModel(id, session.accessToken);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    loadError =
      e instanceof ApiError ? e.message : "Could not load this model release. Try again shortly.";
  }
  if (result && !result.data) notFound();
  const release = result?.data ?? null;
  const manifest = release?.manifest;

  return (
    <>
      <PageHeader
        title={release ? `Model release ${release.revision}` : "Model release"}
        description={
          release
            ? `${release.modelId} — signed manifest, staged rollout, and revocation for this revision.`
            : "Signed manifest, staged rollout, and revocation for this revision."
        }
        actions={
          <Link className="btn btn-sm" href="/models">
            All releases
          </Link>
        }
      />
      {notice ? (
        <div className="banner" role="status">
          <span>{notice}</span>
        </div>
      ) : null}
      {paramError ? <ErrorState message={paramError} /> : null}
      {result ? <SyntheticBanner source={result.source} /> : null}
      {loadError ? <ErrorState message={loadError} /> : null}

      {release ? (
        <>
          <Card title="Release">
            <DefinitionList
              items={[
                ["Release ID", <span key="id" className="mono">{release.id}</span>],
                ["Model", release.modelId],
                ["Revision", <span key="rev" className="mono">{release.revision}</span>],
                ["Status", <StatusBadge key="status" status={release.status} />],
                [
                  "Rollout",
                  `${release.rolloutPercent}% — ${rolloutStage(release.rolloutPercent)}`,
                ],
                ["Policy version", release.policyVersion],
                ["Runtime minimum", release.runtimeMinVersion],
                ["Download size", fmtBytes(release.downloadBytes)],
                ["SHA-256", <span key="sha" className="mono">{release.sha256}</span>],
                ["Created", fmtDate(release.createdAt)],
                ["Released", fmtDate(release.releasedAt)],
                ["Revoked", fmtDate(release.revokedAt)],
                ["Revocation reason", release.revocationReason ?? "—"],
              ]}
            />
            <div
              className="progress"
              role="progressbar"
              aria-valuenow={release.rolloutPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Rollout ${release.rolloutPercent} percent`}
              style={{ marginTop: "var(--s-4)" }}
            >
              <div style={{ width: `${release.rolloutPercent}%` }} />
            </div>
          </Card>

          {manifest ? (
            <Card title="Signed manifest">
              <div className="stack">
                <DefinitionList
                  items={[
                    ["Manifest model", manifest.modelId],
                    ["Manifest revision", <span key="mrev" className="mono">{manifest.revision}</span>],
                    ["Policy version", manifest.policyVersion],
                    ["Runtime minimum", manifest.runtimeMinVersion],
                    ["Download size", fmtBytes(manifest.downloadBytes)],
                    ["SHA-256", <span key="msha" className="mono">{manifest.sha256}</span>],
                    ["Signed at", fmtDate(manifest.signedAt)],
                    [
                      "Signature",
                      <span key="sig" className="mono">{truncateSignature(manifest.signature)}</span>,
                    ],
                    [
                      "Manifest revoked",
                      manifest.revoked ? (
                        <Badge key="mrevoked" tone="danger">revoked</Badge>
                      ) : (
                        <Badge key="mrevoked" tone="success">not revoked</Badge>
                      ),
                    ],
                    [
                      "Supported features",
                      manifest.supportedFeatures.length > 0 ? (
                        <span key="features" className="row-between" style={{ justifyContent: "flex-start" }}>
                          {manifest.supportedFeatures.map((feature) => (
                            <Badge key={feature} tone="accent">
                              {feature.replaceAll("_", " ")}
                            </Badge>
                          ))}
                        </span>
                      ) : (
                        "—"
                      ),
                    ],
                  ]}
                />
                <div>
                  <h3>License notice</h3>
                  <p className="small" style={{ marginTop: "var(--s-1)" }}>
                    {manifest.licenseNotice}
                  </p>
                </div>
                <div>
                  <h3>Chunks</h3>
                  <div className="table-wrap" style={{ marginTop: "var(--s-2)" }}>
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Index</th>
                          <th scope="col">Size</th>
                          <th scope="col">SHA-256</th>
                          <th scope="col">Download host</th>
                        </tr>
                      </thead>
                      <tbody>
                        {manifest.chunks.map((chunk) => (
                          <tr key={chunk.index}>
                            <td>{chunk.index}</td>
                            <td>{fmtBytes(chunk.bytes)}</td>
                            <td>
                              <span className="mono" title={chunk.sha256}>
                                {shortHash(chunk.sha256)}
                              </span>
                            </td>
                            <td>
                              <span className="mono">{urlHost(chunk.url)}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted tiny" style={{ marginTop: "var(--s-2)" }}>
                    Only the download host is shown; chunk URLs may be signed and are never
                    rendered in full.
                  </p>
                </div>
              </div>
            </Card>
          ) : (
            <Card title="Signed manifest">
              <EmptyState
                title="No manifest attached"
                description="This release has no signed manifest in the API response, so chunk and signature details cannot be shown."
              />
            </Card>
          )}

          <Card title="Staged rollout">
            <div className="stack">
              <p className="small muted">
                Current rollout is {release.rolloutPercent}% ({rolloutStage(release.rolloutPercent)}).
                Stages: 0% not rolled out, 1–24% early staged, 25–99% staged, 100% fully released.
                Every change requires a reason and is written to the audit log.
              </p>
              {rolloutBlockedReason(release) ? (
                <div className="banner banner-warning" role="status">
                  <span>{rolloutBlockedReason(release)}</span>
                </div>
              ) : null}
              <form action={updateRolloutAction.bind(null, release.id)} className="stack">
                <div className="form-grid">
                  <Field label="Rollout percent (0–100)" htmlFor="rolloutPercent">
                    <input
                      id="rolloutPercent"
                      name="rolloutPercent"
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      required
                      defaultValue={release.rolloutPercent}
                      disabled={!canRollout(release)}
                    />
                  </Field>
                  <Field label="Reason" htmlFor="rolloutReason">
                    <textarea
                      id="rolloutReason"
                      name="reason"
                      required
                      minLength={3}
                      maxLength={1000}
                      placeholder="Why is the rollout changing? Recorded in the audit log."
                      disabled={!canRollout(release)}
                    />
                  </Field>
                </div>
                <div className="actions" style={{ marginTop: 0 }}>
                  <button type="submit" className="btn btn-primary" disabled={!canRollout(release)}>
                    Update rollout
                  </button>
                </div>
              </form>
            </div>
          </Card>

          <Card title="Revoke this release">
            <div className="stack">
              <div className="banner banner-danger" role="note">
                <span>
                  <strong>Safety note.</strong> Revocation is enforced when a device next
                  reconnects and refreshes its manifest. A device that stays offline keeps the
                  revoked revision until it reconnects, so revocation alone does not remove the
                  offline risk — follow the offline risk policy for affected releases and do not
                  treat this action as an instant kill switch.
                </span>
              </div>
              {revokeBlockedReason(release) ? (
                <p className="small muted">{revokeBlockedReason(release)}</p>
              ) : (
                <form action={revokeModelAction.bind(null, release.id)} className="stack">
                  <Field label="Reason" htmlFor="revokeReason">
                    <textarea
                      id="revokeReason"
                      name="reason"
                      required
                      minLength={3}
                      maxLength={1000}
                      placeholder="Why is this revision being revoked? Recorded in the audit log."
                    />
                  </Field>
                  <Field
                    label={`Type the revision to confirm: ${release.revision}`}
                    htmlFor="confirmRevision"
                  >
                    <input
                      id="confirmRevision"
                      name="confirmRevision"
                      type="text"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={release.revision}
                    />
                  </Field>
                  <div className="actions" style={{ marginTop: 0 }}>
                    <button type="submit" className="btn btn-danger" disabled={!canRevoke(release)}>
                      Revoke release
                    </button>
                  </div>
                </form>
              )}
            </div>
          </Card>
        </>
      ) : null}
    </>
  );
}

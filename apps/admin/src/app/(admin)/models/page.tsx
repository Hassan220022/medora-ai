import Link from "next/link";
import { Card, EmptyState, ErrorState, PageHeader, StatusBadge, SyntheticBanner } from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtBytes, fmtDate, shortHash } from "@/lib/format";
import { rolloutStage } from "@/lib/model-release";
import type { ModelRelease, Sourced } from "@/lib/types";

export default async function ModelsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const session = await requireAdmin("model_release");
  const { notice, error: paramError } = await searchParams;

  let result: Sourced<ModelRelease[]> | null = null;
  let loadError: string | null = null;
  try {
    result = await adminApi.listModels(session.accessToken);
  } catch (e) {
    loadError =
      e instanceof ApiError ? e.message : "Could not load model releases. Try again shortly.";
  }

  return (
    <>
      <PageHeader
        title="Model releases"
        description="Signed on-device model revisions, their staged rollout, and revocation state. Rollout and revocation are managed per revision."
      />
      {notice ? (
        <div className="banner" role="status">
          <span>{notice}</span>
        </div>
      ) : null}
      {paramError ? <ErrorState message={paramError} /> : null}
      {result ? <SyntheticBanner source={result.source} /> : null}
      {loadError ? <ErrorState message={loadError} /> : null}

      {result ? (
        <Card title="Releases">
          {result.data.length === 0 ? (
            <EmptyState
              title="No model releases"
              description="No signed model revision has been published yet."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Revision / model</th>
                    <th scope="col">Status</th>
                    <th scope="col">Rollout</th>
                    <th scope="col">Policy version</th>
                    <th scope="col">Runtime min</th>
                    <th scope="col">Size</th>
                    <th scope="col">SHA-256</th>
                    <th scope="col">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.map((release) => (
                    <tr key={release.id}>
                      <td>
                        <Link href={`/models/${encodeURIComponent(release.id)}`}>
                          <span className="mono">{release.revision}</span>
                        </Link>
                        <div className="muted small">{release.modelId}</div>
                      </td>
                      <td>
                        <StatusBadge status={release.status} />
                      </td>
                      <td>
                        <div>
                          {release.rolloutPercent}%{" "}
                          <span className="muted small">— {rolloutStage(release.rolloutPercent)}</span>
                        </div>
                        <div
                          className="progress"
                          role="progressbar"
                          aria-valuenow={release.rolloutPercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Rollout ${release.rolloutPercent} percent`}
                        >
                          <div style={{ width: `${release.rolloutPercent}%` }} />
                        </div>
                      </td>
                      <td>{release.policyVersion}</td>
                      <td>{release.runtimeMinVersion}</td>
                      <td>{fmtBytes(release.downloadBytes)}</td>
                      <td>
                        <span className="mono" title={release.sha256}>
                          {shortHash(release.sha256)}
                        </span>
                      </td>
                      <td>{fmtDate(release.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}
    </>
  );
}

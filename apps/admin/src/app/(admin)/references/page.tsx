import { Card, EmptyState, ErrorState, PageHeader, StatusBadge, SyntheticBanner } from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDate, shortHash } from "@/lib/format";
import type { ReferencePack, Sourced } from "@/lib/types";

export default async function ReferencesPage() {
  const session = await requireAdmin("model_release");

  let result: Sourced<ReferencePack[]> | null = null;
  let loadError: string | null = null;
  try {
    result = await adminApi.listReferences(session.accessToken);
  } catch (e) {
    loadError =
      e instanceof ApiError ? e.message : "Could not load reference packs. Try again shortly.";
  }

  return (
    <>
      <PageHeader
        title="Reference packs"
        description="Clinically reviewed reference content distributed to devices as signed, jurisdiction-scoped packs."
      />
      {result ? <SyntheticBanner source={result.source} /> : null}
      {loadError ? <ErrorState message={loadError} /> : null}

      <div className="banner" role="note">
        <span>
          Reference packs are <strong>clinically reviewed, signed, and jurisdiction-scoped</strong>:
          a pack is only served for its stated jurisdiction and language, and devices verify the
          signature and SHA-256 before use. Watch review-due and expiry dates — an expired or
          revoked pack must not be relied on for clinical reference content.
        </span>
      </div>

      {result ? (
        <Card title="Packs">
          {result.data.length === 0 ? (
            <EmptyState
              title="No reference packs"
              description="No clinically reviewed reference pack has been published yet."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Version</th>
                    <th scope="col">Jurisdiction</th>
                    <th scope="col">Language</th>
                    <th scope="col">Status</th>
                    <th scope="col">Published</th>
                    <th scope="col">Review due</th>
                    <th scope="col">Expiry</th>
                    <th scope="col">Chunks</th>
                    <th scope="col">SHA-256</th>
                    <th scope="col">Owner</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.map((pack) => (
                    <tr key={pack.id}>
                      <td>
                        {pack.name}
                        <div className="muted mono">{pack.id}</div>
                      </td>
                      <td>
                        <span className="mono">{pack.version}</span>
                      </td>
                      <td>{pack.jurisdiction}</td>
                      <td>{pack.language}</td>
                      <td>
                        <StatusBadge status={pack.status} />
                      </td>
                      <td>{fmtDate(pack.publishedAt)}</td>
                      <td>{fmtDate(pack.reviewDueAt)}</td>
                      <td>{fmtDate(pack.expiresAt)}</td>
                      <td>{pack.chunkCount}</td>
                      <td>
                        <span className="mono" title={pack.sha256}>
                          {shortHash(pack.sha256)}
                        </span>
                      </td>
                      <td>{pack.owner}</td>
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

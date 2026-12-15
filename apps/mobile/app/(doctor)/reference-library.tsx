import React, { useState } from "react";
import { Text } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, ListRow, Screen, SectionTitle, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useReferencePacks } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function ReferenceLibrary() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const packs = useReferencePacks();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useQuery({
    queryKey: ["referenceSearch", submitted],
    queryFn: async () => (submitted.trim() ? (await repo.searchReferences(submitted.trim(), 12)) ?? [] : []),
    enabled: submitted.trim().length >= 2,
  });

  const refreshManifest = async () => {
    setRefreshing(true); setError(null);
    try {
      const manifest: any = await (api as any).getReferencesManifest();
      const list: any[] = Array.isArray(manifest) ? manifest : manifest?.packs ?? [];
      for (const pack of list) {
        await repo.upsertReferencePack(pack, pack.chunks ?? []);
      }
      await queryClient.invalidateQueries({ queryKey: ["referencePacks"] });
      if (list.length === 0) setError(t("doctor.noPacksManifest", "The references manifest listed no packs for this account or jurisdiction."));
    } catch (err) {
      setError(isOfflineError(err)
        ? t("doctor.referencesOffline", "Offline — installed packs remain available; new packs need a connection and a valid license.")
        : errorMessage(err, "Could not refresh the references manifest."));
    } finally { setRefreshing(false); }
  };

  const expired = (pack: any) => pack.expiresAt && new Date(pack.expiresAt) < new Date();

  return (
    <Screen title={t("doctor.references", "Reference library")}
      subtitle={t("doctor.referencesSubLong", "Vetted, licensed packs with jurisdiction, version and expiry. Expired packs are not used for explanations.")}>
      <Button label={t("doctor.refreshPacks", "Check for reference packs")} variant="secondary"
        loading={refreshing} onPress={refreshManifest} />
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.warning, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}

      <SectionTitle title={t("doctor.installedPacks", "Installed packs")} />
      {packs.isError ? <ErrorState body={errorMessage(packs.error)} onRetry={() => packs.refetch()} />
        : packs.isLoading ? <LoadingRows rows={2} />
        : (packs.data ?? []).length === 0 ? (
          <EmptyState title={t("doctor.noPacks", "No reference packs installed")}
            body={t("doctor.noPacksBody", "Without vetted sources, medication information and explanations abstain rather than inventing citations.")} />
        ) : (packs.data ?? []).map((pack: any) => (
          <ListRow key={pack.id} title={pack.name}
            subtitle={[`v${pack.version}`, pack.jurisdiction, pack.language, pack.license].filter(Boolean).join(" · ")}
            meta={[pack.reviewedAt ? `${t("doctor.reviewed", "Reviewed")} ${formatDate(pack.reviewedAt)}` : null,
              pack.expiresAt ? `${t("doctor.expires", "Expires")} ${formatDate(pack.expiresAt)}` : null].filter(Boolean).join(" · ")}
            right={<Badge label={expired(pack) ? t("doctor.expired", "Expired") : t("doctor.current", "Current")}
              tone={expired(pack) ? "danger" : "success"} />} />
        ))}

      <SectionTitle title={t("doctor.searchReferences", "Search references")} />
      <TextField label={t("doctor.searchReferencesLabel", "Search installed references")} value={query} onChangeText={setQuery}
        placeholder="e.g. metformin" autoCapitalize="none" />
      <Button label={t("medRef.search", "Search references")} variant="secondary"
        disabled={query.trim().length < 2} onPress={() => setSubmitted(query.trim())} />
      {search.isFetching ? <LoadingRows rows={2} />
        : submitted && (search.data ?? []).length === 0 ? (
          <EmptyState title={t("medRef.noSources", "No vetted reference found")}
            body={t("doctor.noSearchResults", "No installed pack covers this query. Medora abstains instead of inventing sources.")} />
        ) : (search.data ?? []).map((chunk: any) => (
          <Card key={chunk.id}>
            <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{chunk.title}</Text>
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>{chunk.body}</Text>
            <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
              {chunk.sourceLabel} · {chunk.packId}
            </Text>
          </Card>
        ))}
    </Screen>
  );
}

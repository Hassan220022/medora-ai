import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, Disclaimer, EmptyState, ErrorState, FilterChips, ListItem,
  Screen, SectionHeader, SkeletonCard, TextField,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useReferencePacks } from "../../src/features/hooks";
import { errorMessage, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";

type PackFilter = "all" | "current" | "expired";

export default function ReferenceLibrary() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const packs = useReferencePacks();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PackFilter>("all");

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

  const allPacks: any[] = useMemo(() => packs.data ?? [], [packs.data]);
  const visiblePacks = useMemo(() => allPacks.filter((pack: any) =>
    filter === "all" || (filter === "expired" ? !!expired(pack) : !expired(pack))),
  [allPacks, filter]);
  const expiredCount = allPacks.filter((p: any) => !!expired(p)).length;

  return (
    <Screen>
      <SectionHeader
        overline={t("doctor.referencesEyebrow", "Licensed knowledge")}
        title={t("doctor.references", "Reference library")}
        subtitle={t("doctor.referencesSubLong", "Vetted, licensed packs with jurisdiction, version and expiry. Expired packs are not used for explanations.")}
      />

      <Banner
        tone="accent"
        icon="shield"
        title={t("doctor.nonPrescribingTitle", "Sources inform explanations — Medora does not prescribe")}
        body={t("doctor.nonPrescribingBody", "Reference packs ground explanations and medication information. They never generate prescriptions or dose changes.")}
      />

      <Button
        label={t("doctor.refreshPacks", "Check for reference packs")}
        variant="secondary"
        icon="refresh"
        loading={refreshing}
        onPress={refreshManifest}
      />
      {error ? (
        <Banner tone="warning" icon="wifi-off" title={t("doctor.referencesNote", "Reference update note")} body={error} />
      ) : null}

      <SectionHeader
        title={t("doctor.installedPacks", "Installed packs")}
        count={allPacks.length}
        icon="book"
      />

      <FilterChips<PackFilter>
        accessibilityLabel={t("doctor.packFilter", "Filter reference packs")}
        value={filter}
        onChange={setFilter}
        options={[
          { label: t("records.all", "All"), value: "all", count: allPacks.length },
          { label: t("doctor.current", "Current"), value: "current", count: allPacks.length - expiredCount },
          { label: t("doctor.expired", "Expired"), value: "expired", count: expiredCount },
        ]}
      />

      {packs.isError ? <ErrorState body={errorMessage(packs.error)} onRetry={() => packs.refetch()} />
        : packs.isLoading ? <SkeletonCard icon lines={2} />
        : visiblePacks.length === 0 ? (
          <EmptyState
            icon="book"
            title={t("doctor.noPacks", "No reference packs installed")}
            body={allPacks.length === 0
              ? t("doctor.noPacksBody", "Without vetted sources, medication information and explanations abstain rather than inventing citations.")
              : t("doctor.noPacksMatch", "No installed pack matches this filter.")}
          />
        ) : visiblePacks.map((pack: any) => (
          <ListItem
            key={pack.id}
            icon="book"
            iconTone={expired(pack) ? "danger" : "accent"}
            title={pack.name}
            subtitle={[`v${pack.version}`, pack.jurisdiction, pack.language, pack.license].filter(Boolean).join(" · ")}
            meta={[pack.reviewedAt ? `${t("doctor.reviewed", "Reviewed")} ${formatDate(pack.reviewedAt)}` : null,
              pack.expiresAt ? `${t("doctor.expires", "Expires")} ${formatDate(pack.expiresAt)}` : null].filter(Boolean).join(" · ")}
            badge={expired(pack) ? t("doctor.expired", "Expired") : t("doctor.current", "Current")}
            badgeTone={expired(pack) ? "danger" : "success"}
          />
        ))}

      <SectionHeader
        title={t("doctor.searchReferences", "Search references")}
        subtitle={t("doctor.searchReferencesSub", "Search only what is installed on this device.")}
        icon="search"
      />
      <Card>
        <TextField
          label={t("doctor.searchReferencesLabel", "Search installed references")}
          value={query}
          onChangeText={setQuery}
          placeholder="e.g. metformin"
          autoCapitalize="none"
          icon="search"
        />
        <Button
          label={t("medRef.search", "Search references")}
          variant="secondary"
          icon="search"
          disabled={query.trim().length < 2}
          onPress={() => setSubmitted(query.trim())}
        />
      </Card>

      {search.isFetching ? <SkeletonCard lines={3} />
        : submitted && (search.data ?? []).length === 0 ? (
          <EmptyState
            icon="search"
            title={t("medRef.noSources", "No vetted reference found")}
            body={t("doctor.noSearchResults", "No installed pack covers this query. Medora abstains instead of inventing sources.")}
          />
        ) : (search.data ?? []).map((chunk: any) => (
          <Card key={chunk.id}>
            <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold }}>
              {chunk.title}
            </Text>
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
              {chunk.body}
            </Text>
            <View style={{ flexDirection: "row", gap: spacing[50], flexWrap: "wrap", alignItems: "center" }}>
              <Badge label={String(chunk.sourceLabel ?? "")} tone="accent" icon="book" />
              <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {chunk.packId}
              </Text>
            </View>
          </Card>
        ))}

      <Disclaimer />
    </Screen>
  );
}

import React, { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing } from "@medora/design-system";
import {
  Button, EmptyState, ErrorState, FilterChips, IconButton, ListItem, Screen, TextField,
} from "../../src/ui/components";
import { repo, useConversations, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime } from "../../src/features/format";

type RangeFilter = "all" | "week";

export default function Conversations() {
  const router = useRouter();
  const { t } = useTranslation();
  const { scopeId } = usePatientScope();
  const conversations = useConversations(scopeId);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [range, setRange] = useState<RangeFilter>("all");

  const convList: any[] = conversations.data ?? [];
  const previewKey = convList.map((c) => `${c.id}:${c.updatedAt ?? c.createdAt ?? ""}`).join("|");
  const previews = useQuery({
    queryKey: ["conversationPreviews", scopeId, previewKey],
    queryFn: async () => {
      const out: Record<string, string> = {};
      for (const c of convList) {
        const msgs = (await repo.listMessages(c.id)) ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.body) out[c.id] = String(last.body).replace(/\s+/g, " ").trim().slice(0, 110);
      }
      return out;
    },
    enabled: convList.length > 0,
  });
  const snippets = previews.data ?? {};

  // Lazy state init captures the 7-day cutoff once (avoids impure Date.now in render body).
  const [weekAgo] = useState(() => Date.now() - 7 * 24 * 60 * 60 * 1000);
  const inRange = (iso?: string | null) => {
    if (range === "all") return true;
    if (!iso) return false;
    const d = new Date(iso);
    return !Number.isNaN(d.getTime()) && d.getTime() >= weekAgo;
  };
  const query = search.trim().toLowerCase();
  const visible = convList.filter((c) => {
    if (!inRange(c.updatedAt ?? c.createdAt)) return false;
    if (!query) return true;
    const title = String(c.title ?? "").toLowerCase();
    const snippet = String(snippets[c.id] ?? "").toLowerCase();
    return title.includes(query) || snippet.includes(query);
  });
  const weekCount = convList.filter((c) => inRange(c.updatedAt ?? c.createdAt)).length;

  const remove = (conv: any) => confirmAction(
    t("conversations.deleteTitle", "Delete conversation?"),
    t("conversations.deleteBody", "This conversation and its messages are removed from this device."),
    t("common.delete", "Delete"),
    async () => {
      await repo.deleteConversation(conv.id);
      await queryClient.invalidateQueries({ queryKey: ["conversations", scopeId] });
      await queryClient.invalidateQueries({ queryKey: ["conversationPreviews", scopeId] });
    }, true);

  const filtered = query.length > 0 || range !== "all";
  const clearFilters = () => { setSearch(""); setRange("all"); };

  return (
    <Screen
      title={t("conversations.title", "Conversation history")}
      subtitle={t("conversations.subtitle", "Stored only in this profile's local vault.")}
    >
      <Button
        label={t("chat.new", "New chat")}
        icon="plus"
        onPress={() => router.push("/(patient)/chat" as any)}
      />

      <TextField
        label={t("conversations.search", "Search conversations")}
        value={search}
        onChangeText={setSearch}
        placeholder={t("conversations.searchPlaceholder", "Search by title or message")}
        icon="search"
        autoCapitalize="none"
        helper={t("conversations.searchHint", "Search runs only on this device.")}
      />

      <FilterChips<RangeFilter>
        accessibilityLabel={t("conversations.filterLabel", "Filter conversations by date")}
        scrollable={false}
        value={range}
        onChange={setRange}
        options={[
          { label: t("conversations.filterAll", "All"), value: "all", count: convList.length, icon: "chat" },
          { label: t("conversations.filterWeek", "Last 7 days"), value: "week", count: weekCount, icon: "clock" },
        ]}
      />

      {conversations.isError ? (
        <ErrorState body={errorMessage(conversations.error)} onRetry={() => conversations.refetch()} />
      ) : conversations.isLoading ? (
        <LoadingRows rows={3} />
      ) : convList.length === 0 ? (
        <EmptyState
          icon="chat"
          title={t("conversations.emptyTitle", "No conversations yet")}
          body={t("conversations.emptyBody", "Ask Medora about a confirmed report or visit preparation.")}
          actionLabel={t("chat.new", "New chat")}
          onAction={() => router.push("/(patient)/chat" as any)}
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon="search"
          title={t("conversations.noMatchTitle", "No matching conversations")}
          body={t("conversations.noMatchBody", "Try a different search term or date filter.")}
          actionLabel={t("conversations.clearFilters", "Clear filters")}
          onAction={clearFilters}
        />
      ) : (
        <View style={{ gap: spacing[100] }}>
          {visible.map((c: any) => (
            <ListItem
              key={c.id}
              icon="chat"
              title={c.title || t("conversations.untitled", "Conversation")}
              subtitle={formatDateTime(c.updatedAt ?? c.createdAt)}
              meta={snippets[c.id] || undefined}
              accessibilityLabel={c.title || t("conversations.untitled", "Conversation")}
              onPress={() => router.push({ pathname: "/(patient)/chat", params: { conversationId: c.id } } as any)}
              right={
                <IconButton
                  icon="trash"
                  variant="danger"
                  accessibilityLabel={`${t("common.delete", "Delete")} ${c.title || t("conversations.untitled", "Conversation")}`}
                  onPress={() => remove(c)}
                />
              }
            />
          ))}
        </View>
      )}

      {filtered && visible.length > 0 ? (
        <Button label={t("conversations.clearFilters", "Clear filters")} variant="ghost" onPress={clearFilters} />
      ) : null}
    </Screen>
  );
}

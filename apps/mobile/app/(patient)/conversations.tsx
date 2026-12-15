import React from "react";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, ErrorState, ListRow, Screen } from "../../src/ui/components";
import { repo, useConversations, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime } from "../../src/features/format";

export default function Conversations() {
  const router = useRouter();
  const { t } = useTranslation();
  const { scopeId } = usePatientScope();
  const conversations = useConversations(scopeId);
  const queryClient = useQueryClient();

  const remove = (conv: any) => confirmAction(
    t("conversations.deleteTitle", "Delete conversation?"),
    t("conversations.deleteBody", "This conversation and its messages are removed from this device."),
    t("common.delete", "Delete"),
    async () => {
      await repo.deleteConversation(conv.id);
      await queryClient.invalidateQueries({ queryKey: ["conversations", scopeId] });
    }, true);

  return (
    <Screen title={t("conversations.title", "Conversation history")}
      subtitle={t("conversations.subtitle", "Stored only in this profile's local vault.")}>
      <Button label={t("chat.new", "New chat")} onPress={() => router.push("/(patient)/chat" as any)} />
      {conversations.isError ? <ErrorState body={errorMessage(conversations.error)} onRetry={() => conversations.refetch()} />
        : conversations.isLoading ? <LoadingRows rows={3} />
        : (conversations.data ?? []).length === 0 ? (
          <EmptyState title={t("conversations.emptyTitle", "No conversations yet")}
            body={t("conversations.emptyBody", "Ask Medora about a confirmed report or visit preparation.")}
            actionLabel={t("chat.new", "New chat")} onAction={() => router.push("/(patient)/chat" as any)} />
        ) : (conversations.data ?? []).map((c: any) => (
          <ListRow key={c.id} title={c.title || t("conversations.untitled", "Conversation")}
            subtitle={formatDateTime(c.updatedAt ?? c.createdAt)}
            onPress={() => router.push({ pathname: "/(patient)/chat", params: { conversationId: c.id } } as any)}
            right={<Button label={t("common.delete", "Delete")} variant="ghost" onPress={() => remove(c)} />} />
        ))}
    </Screen>
  );
}

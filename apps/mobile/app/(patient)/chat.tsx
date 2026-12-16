import React, { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { aiService, newId, nowIso, repo, runAi, useApp, usePatientScope } from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../src/features/common";
import { errorMessage } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

export default function Chat() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ conversationId?: string }>();
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(params.conversationId ?? null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<AiResult | null>(null);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const messages = useQuery({
    queryKey: ["messages", conversationId],
    queryFn: async () => (conversationId ? (await repo.listMessages(conversationId)) ?? [] : []),
    enabled: !!conversationId,
  });

  // Adopt a conversation id arriving via route params (e.g. from History),
  // adjusting state during render; local changes (New chat, first send)
  // are untouched until the param itself changes to a new id.
  const [prevParamConversationId, setPrevParamConversationId] = useState(params.conversationId);
  if (params.conversationId !== prevParamConversationId) {
    setPrevParamConversationId(params.conversationId);
    if (params.conversationId) setConversationId(params.conversationId);
  }

  const ensureConversation = async (firstText: string): Promise<string> => {
    if (conversationId) return conversationId;
    const conv = await repo.createConversation(scopeId, firstText.slice(0, 60) || "Conversation");
    const id = conv?.id ?? newId();
    setConversationId(id);
    await queryClient.invalidateQueries({ queryKey: ["conversations", scopeId] });
    return id;
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setSendError(null); setDraft(""); setLastResult(null);
    try {
      const convId = await ensureConversation(text);
      const history = messages.data ?? [];
      await repo.addMessage({ id: newId(), conversationId: convId, role: "user", body: text, sourceIds: [], createdAt: nowIso() });
      await queryClient.invalidateQueries({ queryKey: ["messages", convId] });
      const result = await runAi(() => aiService.chat({
        role: app.role, locale: app.locale, patientScope: scopeId, text, history, modelId: app.modelId ?? undefined,
      }));
      setLastResult(result);
      if (result.status === "ok" || result.status === "abstention") {
        await repo.addMessage({
          id: newId(), conversationId: convId, role: "assistant", body: result.output.summary,
          aiOutputJson: JSON.stringify(result.output), sourceIds: result.output.sourceIds ?? [], createdAt: nowIso(),
        });
      } else if (result.status === "red_flag") {
        await repo.addMessage({ id: newId(), conversationId: convId, role: "assistant", body: result.guidance, sourceIds: [], createdAt: nowIso() });
      }
      // engine_unavailable: nothing is saved as an assistant answer — no fake replies.
      await queryClient.invalidateQueries({ queryKey: ["messages", convId] });
      await queryClient.invalidateQueries({ queryKey: ["conversations", scopeId] });
    } catch (err) {
      setSendError(errorMessage(err, "Could not send your message on this device."));
    } finally { setSending(false); }
  };

  return (
    <Screen scroll={false} title={t("chat.title", "Ask Medora")}
      subtitle={t("chat.subtitle", "Plain-language explanations from your confirmed records. Not diagnosis or prescribing.")}
      headerRight={
        <View style={{ flexDirection: "row", gap: spacing[75] }}>
          <Button label={t("chat.history", "History")} variant="secondary"
            onPress={() => router.push("/(patient)/conversations" as any)}
            style={{ minHeight: 36, paddingHorizontal: spacing[100], paddingVertical: spacing[50] }} />
          <Button label={t("chat.new", "New")} variant="ghost"
            onPress={() => { setConversationId(null); setLastResult(null); }}
            style={{ minHeight: 36, paddingHorizontal: spacing[100], paddingVertical: spacing[50] }} />
        </View>
      }>
      <KeyboardAvoidingView style={{ flex: 1, gap: spacing[100] }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <EngineBanner compact />
        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ gap: spacing[100], paddingBottom: spacing[200] }}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}>
          {messages.isLoading ? <LoadingRows rows={2} />
            : (messages.data ?? []).length === 0 && !lastResult ? (
              <EmptyState title={t("chat.emptyTitle", "Ask about your reports")}
                body={t("chat.emptyBody", "For example: “Explain my latest lab report in plain language” or “What questions should I ask at my next visit?” If you may be having an emergency, contact emergency services instead.")} />
            ) : (messages.data ?? []).map((m: any) => (
              <Card key={m.id} style={m.role === "user"
                ? { backgroundColor: theme.surfaceMuted, alignSelf: "flex-end", maxWidth: "88%" }
                : { alignSelf: "flex-start", maxWidth: "94%" }}>
                <Badge label={m.role === "user" ? t("chat.you", "You") : t("chat.medora", "Medora AI")}
                  tone={m.role === "user" ? "neutral" : "accent"} />
                <Text style={{ ...textStyles.body3, color: theme.text, fontFamily: "Manrope_400Regular" }}>{m.body}</Text>
                {(m.sourceIds ?? []).length ? (
                  <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
                    {t("chat.sources", "Sources")}: {m.sourceIds.join(", ")}
                  </Text>
                ) : null}
              </Card>
            ))}
          <AiResultView result={lastResult} />
          {sending ? <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("chat.thinking", "Checking safety rules and sources on this device…")}
          </Text> : null}
        </ScrollView>
        <View style={{ gap: spacing[100] }}>
          {sendError ? <ErrorState body={sendError} /> : null}
          <TextField label={t("chat.inputLabel", "Your question")} value={draft} onChangeText={setDraft}
            placeholder={t("chat.placeholder", "Ask about a report, medication information, or visit preparation")}
            multiline accessibilityLabel={t("chat.inputLabel", "Your question")} />
          <Button label={t("chat.send", "Send")} loading={sending} disabled={!draft.trim()} onPress={send} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

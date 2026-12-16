import React, { useEffect, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  ActionChip, Badge, Banner, Card, EmptyState, IconButton, Screen, Skeleton, TextField,
} from "../../../src/ui/components";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { aiService, newId, nowIso, repo, runAi, useApp, usePatientScope } from "../../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../../src/features/common";
import { errorMessage } from "../../../src/features/format";
import type { AiResult } from "../../../src/shared/types";

export default function Chat() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const params = useLocalSearchParams<{ conversationId?: string }>();
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(params.conversationId ?? null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<AiResult | null>(null);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  // The iOS 26 Liquid Glass tab bar floats over content. While the keyboard is
  // closed the composer needs clearance above it; when the keyboard is open the
  // KeyboardAvoidingView already lifts the composer, so the extra pad is dropped.
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", () => setKeyboardVisible(true));
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const tabBarClearance = Platform.OS === "ios" && !keyboardVisible ? spacing[800] : 0;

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

  const suggestions = [
    { key: "explain", label: t("chat.suggestExplain", "Explain my latest lab report"), icon: "lab" as const },
    { key: "visit", label: t("chat.suggestVisit", "What should I ask at my next visit?"), icon: "clipboard" as const },
    { key: "meds", label: t("chat.suggestMeds", "Explain my medication list"), icon: "pill" as const },
  ];
  const list = messages.data ?? [];
  const isEmpty = list.length === 0 && !lastResult;

  return (
    <Screen
      scroll={false}
      title={t("chat.title", "Ask Medora")}
      subtitle={t("chat.subtitle", "Plain-language explanations from your confirmed records. Not diagnosis or prescribing.")}
      headerRight={
        <View style={{ flexDirection: "row", gap: spacing[50] }}>
          <IconButton
            icon="clock"
            variant="ghost"
            accessibilityLabel={t("chat.history", "Conversation history")}
            onPress={() => router.push("/(patient)/conversations" as any)}
          />
          <IconButton
            icon="plus"
            variant="tonal"
            accessibilityLabel={t("chat.new", "New chat")}
            onPress={() => { setConversationId(null); setLastResult(null); }}
          />
        </View>
      }
    >
      <KeyboardAvoidingView style={{ flex: 1, gap: spacing[100] }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <EngineBanner compact />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[75], alignItems: "center" }}>
          <Badge label={t("chat.contextGrounded", "Grounded in confirmed records")} tone="accent" icon="shield" />
          {current?.displayName ? <Badge label={current.displayName} tone="neutral" icon="user" /> : null}
          {app.localOnly ? <Badge label={t("chat.contextLocal", "On-device only")} tone="neutral" icon="lock" /> : null}
        </View>

        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: spacing[100], paddingBottom: spacing[200] }}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => { if (!isEmpty) scrollRef.current?.scrollToEnd({ animated: true }); }}
        >
          {messages.isLoading ? <LoadingRows rows={2} />
            : isEmpty ? (
              <>
                <EmptyState
                  icon="sparkle"
                  title={t("chat.emptyTitle", "Ask about your reports")}
                  body={t("chat.emptyBody", "For example: \"Explain my latest lab report in plain language\" or \"What questions should I ask at my next visit?\" If you may be having an emergency, contact emergency services instead.")}
                />
                <View style={{ gap: spacing[75] }}>
                  <Text style={{ ...textStyles.caption4, color: theme.textMuted, fontFamily: fontFace.medium, letterSpacing: 0.6, textTransform: "uppercase" }}>
                    {t("chat.suggestions", "Suggested questions")}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[75] }}>
                    {suggestions.map((s) => (
                      <ActionChip key={s.key} label={s.label} icon={s.icon} onPress={() => setDraft(s.label)} />
                    ))}
                  </View>
                </View>
              </>
            ) : list.map((m: any) => (
              m.role === "user" ? (
                <Card key={m.id} variant="accent" style={{ alignSelf: "flex-end", maxWidth: "88%" }}>
                  <Badge label={t("chat.you", "You")} tone="neutral" icon="user" />
                  <Text style={{ ...textStyles.body3, color: theme.text, fontFamily: fontFace.regular }}>{m.body}</Text>
                </Card>
              ) : (
                <Card key={m.id} style={{ alignSelf: "flex-start", maxWidth: "94%" }}>
                  <Badge label={t("chat.medora", "Medora AI")} tone="accent" icon="sparkle" />
                  <Text style={{ ...textStyles.body3, color: theme.text, fontFamily: fontFace.regular }}>{m.body}</Text>
                  {(m.sourceIds ?? []).length ? (
                    <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                      {t("chat.sources", "Sources")}: {m.sourceIds.join(", ")}
                    </Text>
                  ) : null}
                </Card>
              )
            ))}
          <AiResultView result={lastResult} />
          {sending ? (
            <Card variant="muted">
              <Badge label={t("chat.medora", "Medora AI")} tone="accent" icon="sparkle" />
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {t("chat.thinking", "Checking safety rules and sources on this device…")}
              </Text>
              <Skeleton height={14} width="90%" />
              <Skeleton height={14} width="65%" />
            </Card>
          ) : null}
        </ScrollView>

        <View style={{ gap: spacing[75], paddingBottom: tabBarClearance }}>
          {sendError ? <Banner tone="danger" body={sendError} /> : null}
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: spacing[75] }}>
            <View style={{ flex: 1 }}>
              <TextField
                label={t("chat.inputLabel", "Your question")}
                value={draft}
                onChangeText={setDraft}
                placeholder={t("chat.placeholder", "Ask about a report, medication information, or visit preparation")}
                multiline
                accessibilityLabel={t("chat.inputLabel", "Your question")}
              />
            </View>
            <IconButton
              icon="send"
              variant="tonal"
              accessibilityLabel={t("chat.send", "Send")}
              disabled={!draft.trim() || sending}
              loading={sending}
              onPress={send}
              style={{ marginBottom: spacing[50] }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

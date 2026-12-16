import React, { useEffect, useState } from "react";
import {
  AccessibilityInfo, ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet,
  Switch, Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle,
} from "react-native";
import { useCanGoBack, useRouter, useSegments } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline, Rect } from "react-native-svg";
import { Icon } from "./icons";
import { minTouchTarget, radius, spacing, textStyles, typeScale } from "@medora/design-system";
import { DISCLAIMER } from "@medora/medical-policy";
import type { AiOutput } from "@medora/contracts";
import { useTheme } from "../theme/ThemeProvider";
import { flagLabel, flagTone, titleCase } from "../features/format";

/* Manrope weights loaded in app/_layout; unknown family falls back to system font. */
function fontFor(weight?: string): string {
  if (weight === "600" || weight === "700") return "Manrope_600SemiBold";
  if (weight === "500") return "Manrope_500Medium";
  return "Manrope_400Regular";
}
function txt(style: { fontSize: number; lineHeight: number; fontWeight: string }, color: string): TextStyle {
  return { fontSize: style.fontSize, lineHeight: style.lineHeight, fontWeight: style.fontWeight as TextStyle["fontWeight"], fontFamily: fontFor(style.fontWeight), color };
}
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (mounted) setReduced(v); }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => { mounted = false; sub.remove(); };
  }, []);
  return reduced;
}

/* ---------------- Screen ---------------- */
const ROOT_TAB_KEYS = new Set([
  "(patient)",
  "(patient)/index",
  "(patient)/chat",
  "(patient)/records",
  "(patient)/profile",
  "(doctor)",
  "(doctor)/index",
  "(doctor)/patients",
  "(doctor)/workspace",
  "(doctor)/settings",
  "(onboarding)/welcome",
]);

export function Screen(props: {
  title?: string; subtitle?: string; children: React.ReactNode; scroll?: boolean;
  headerRight?: React.ReactNode; showBack?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const canGoBackNav = useCanGoBack();
  const segments = useSegments();
  const routeKey = segments.join("/");
  const isTabRoot = ROOT_TAB_KEYS.has(routeKey);
  const canGoBack = props.showBack ?? (!isTabRoot && canGoBackNav);
  const topPad = Math.max(insets.top + spacing[75], spacing[200]);
  const bottomPad = props.scroll === false ? Math.max(insets.bottom, spacing[200]) : spacing[400];
  const body = (
    <View style={[{ flex: 1, paddingHorizontal: spacing[200], paddingTop: topPad, paddingBottom: bottomPad, gap: spacing[200] }, props.style]}>
      {props.title || canGoBack || props.headerRight ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
          {canGoBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={() => router.back()}
              style={({ pressed }) => ({
                width: minTouchTarget,
                height: minTouchTarget,
                marginLeft: -spacing[100],
                marginTop: -spacing[50],
                alignItems: "center",
                justifyContent: "center",
                borderRadius: radius.full,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <Icon name="caret-left" size={22} color={theme.text} />
            </Pressable>
          ) : null}
          <View style={{ flex: 1, gap: spacing[50] }}>
            {props.title ? <Text accessibilityRole="header" style={txt(textStyles.heading5, theme.text)}>{props.title}</Text> : null}
            {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
          </View>
          {props.headerRight}
        </View>
      ) : null}
      {props.children}
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {props.scroll === false ? body : (
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {body}
        </ScrollView>
      )}
    </View>
  );
}

/* ---------------- Card ---------------- */
export function Card(props: { children: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  const style: ViewStyle = {
    backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1,
    borderRadius: radius.lg, padding: spacing[200], gap: spacing[100],
  };
  if (!props.onPress) return <View style={[style, props.style]}>{props.children}</View>;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel} onPress={props.onPress}
      style={({ pressed }) => [style, { opacity: pressed ? 0.85 : 1, minHeight: minTouchTarget }, props.style]}
    >{props.children}</Pressable>
  );
}

/* ---------------- Button ---------------- */
export function Button(props: {
  label: string; onPress?: () => void; variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean; loading?: boolean; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const variant = props.variant ?? "primary";
  const bg = variant === "primary" ? theme.accent : variant === "danger" ? theme.danger : variant === "secondary" ? theme.surfaceMuted : "transparent";
  const fg = variant === "primary" ? theme.onAccent : variant === "danger" ? "#FFFFFF" : theme.text;
  const disabled = props.disabled || props.loading;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: !!disabled, busy: !!props.loading }}
      disabled={disabled} onPress={props.onPress}
      style={({ pressed }) => [{
        minHeight: minTouchTarget, borderRadius: radius.md, backgroundColor: bg,
        borderWidth: variant === "secondary" || variant === "ghost" ? 1 : 0, borderColor: theme.border,
        alignItems: "center", justifyContent: "center", paddingHorizontal: spacing[300], paddingVertical: spacing[100],
        opacity: disabled ? 0.45 : pressed ? 0.85 : 1, flexDirection: "row", gap: spacing[75],
      }, props.style]}
    >
      {props.loading ? <ActivityIndicator color={fg} size="small" /> : null}
      <Text style={[txt(textStyles.buttonMd, fg), { textAlign: "center" }]}>{props.label}</Text>
    </Pressable>
  );
}

/* ---------------- Chip ---------------- */
export function Chip(props: { label: string; selected?: boolean; onPress?: () => void; accessibilityLabel?: string }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected: !!props.selected }} onPress={props.onPress} disabled={!props.onPress}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        minHeight: minTouchTarget, justifyContent: "center", paddingHorizontal: spacing[200], paddingVertical: spacing[75],
        borderRadius: radius.full, borderWidth: 1,
        borderColor: props.selected ? theme.accent : theme.border,
        backgroundColor: props.selected ? theme.accent : theme.surface, opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={txt(textStyles.body5, props.selected ? theme.onAccent : theme.text)}>{props.label}</Text>
    </Pressable>
  );
}

/* ---------------- TextField ---------------- */
export function TextField(props: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string;
  error?: string; helper?: string; multiline?: boolean; secureTextEntry?: boolean;
  keyboardType?: "default" | "email-address" | "numeric" | "decimal-pad" | "phone-pad";
  autoCapitalize?: "none" | "sentences" | "words"; editable?: boolean; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing[50] }}>
      <Text style={txt(textStyles.title4, theme.text)}>{props.label}</Text>
      <TextInput
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        value={props.value} onChangeText={props.onChangeText} placeholder={props.placeholder}
        placeholderTextColor={theme.textMuted} multiline={props.multiline}
        secureTextEntry={props.secureTextEntry} keyboardType={props.keyboardType ?? "default"}
        autoCapitalize={props.autoCapitalize ?? "sentences"} editable={props.editable !== false}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{
          minHeight: props.multiline ? 96 : minTouchTarget, borderWidth: focused ? 2 : 1,
          borderColor: props.error ? theme.danger : focused ? theme.focus : theme.border,
          borderRadius: radius.md, backgroundColor: theme.surface, color: theme.text,
          paddingHorizontal: spacing[200], paddingVertical: spacing[100],
          textAlignVertical: props.multiline ? "top" : "center",
          ...txt(textStyles.body3, theme.text),
        }}
      />
      {props.error ? <Text accessibilityRole="alert" style={txt(textStyles.caption4, theme.danger)}>{props.error}</Text>
        : props.helper ? <Text style={txt(textStyles.caption5, theme.textMuted)}>{props.helper}</Text> : null}
    </View>
  );
}

/* ---------------- SectionTitle ---------------- */
export function SectionTitle(props: { title: string; subtitle?: string; actionLabel?: string; onAction?: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
      <View style={{ flex: 1, gap: spacing[25] }}>
        <Text accessibilityRole="header" style={txt(textStyles.heading6, theme.text)}>{props.title}</Text>
        {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
      </View>
      {props.actionLabel && props.onAction ? (
        <Pressable accessibilityRole="button" accessibilityLabel={props.actionLabel} onPress={props.onAction}
          style={{ minHeight: minTouchTarget, justifyContent: "center", paddingHorizontal: spacing[75] }}>
          <Text style={txt(textStyles.body5, theme.accent)}>{props.actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ---------------- EmptyState / ErrorState ---------------- */
export function EmptyState(props: { title: string; body?: string; actionLabel?: string; onAction?: () => void }) {
  const { theme } = useTheme();
  return (
    <Card style={{ alignItems: "flex-start" }}>
      <Text accessibilityRole="header" style={txt(textStyles.title2, theme.text)}>{props.title}</Text>
      {props.body ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.body}</Text> : null}
      {props.actionLabel && props.onAction ? <Button label={props.actionLabel} variant="secondary" onPress={props.onAction} /> : null}
    </Card>
  );
}

export function ErrorState(props: { title?: string; body?: string; onRetry?: () => void }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="alert" style={{
      backgroundColor: theme.surface, borderColor: theme.danger, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing[200], gap: spacing[100],
    }}>
      <Text style={txt(textStyles.title2, theme.danger)}>{props.title ?? "Something went wrong"}</Text>
      {props.body ? <Text style={txt(textStyles.body6, theme.text)}>{props.body}</Text> : null}
      {props.onRetry ? <Button label="Try again" variant="secondary" onPress={props.onRetry} /> : null}
    </View>
  );
}

/* ---------------- Skeleton ---------------- */
export function Skeleton(props: { height?: number; width?: number | `${number}%`; label?: string }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(0.55));
  useEffect(() => {
    if (reduced) { opacity.setValue(0.7); return; }
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.55, duration: 700, useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [opacity, reduced]);
  return (
    <Animated.View
      accessibilityLabel={props.label ?? "Loading"} accessibilityRole="progressbar"
      style={{ height: props.height ?? 20, width: props.width ?? "100%", borderRadius: radius.md, backgroundColor: theme.surfaceMuted, opacity }}
    />
  );
}

/* ---------------- ListRow ---------------- */
export function ListRow(props: {
  title: string; subtitle?: string; meta?: string; onPress?: () => void;
  right?: React.ReactNode; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const content = (
    <>
      <View style={{ flex: 1, gap: spacing[25] }}>
        <Text style={txt(textStyles.title3, theme.text)}>{props.title}</Text>
        {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
        {props.meta ? <Text style={txt(textStyles.caption5, theme.textMuted)}>{props.meta}</Text> : null}
      </View>
      {props.right ?? (props.onPress ? <Icon name="caret-right" size={18} color={theme.textMuted} /> : null)}
    </>
  );
  const style: ViewStyle = {
    flexDirection: "row", alignItems: "center", gap: spacing[100], minHeight: minTouchTarget,
    backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1,
    borderRadius: radius.lg, padding: spacing[200],
  };
  if (!props.onPress) return <View style={style}>{content}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.title}
      onPress={props.onPress} style={({ pressed }) => [style, { opacity: pressed ? 0.85 : 1 }]}>{content}</Pressable>
  );
}

/* ---------------- Badge ---------------- */
export function Badge(props: { label: string; tone?: "neutral" | "success" | "warning" | "danger" | "accent" }) {
  const { theme } = useTheme();
  const tone = props.tone ?? "neutral";
  const color = tone === "success" ? theme.success : tone === "warning" ? theme.warning
    : tone === "danger" ? theme.danger : tone === "accent" ? theme.accent : theme.textMuted;
  return (
    <View style={{
      alignSelf: "flex-start", borderWidth: 1, borderColor: color, borderRadius: radius.full,
      paddingHorizontal: spacing[100], paddingVertical: spacing[25], backgroundColor: theme.surface,
    }}>
      <Text style={txt(textStyles.caption4, color)}>{props.label}</Text>
    </View>
  );
}

/* ---------------- Disclaimer ---------------- */
export function Disclaimer(props: { compact?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="text" style={{
      backgroundColor: theme.surfaceMuted, borderRadius: radius.md,
      paddingHorizontal: spacing[200], paddingVertical: props.compact ? spacing[75] : spacing[100],
    }}>
      <Text style={txt(props.compact ? textStyles.caption5 : textStyles.body6, theme.textMuted)}>{DISCLAIMER}</Text>
    </View>
  );
}

/* ---------------- AiOutputView ---------------- */
export function AiOutputView(props: { output: AiOutput }) {
  const { theme } = useTheme();
  const o = props.output;
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap", alignItems: "center" }}>
        <Badge label={o.kind === "abstention" ? "No verified answer" : "AI-generated — review required"} tone={o.kind === "abstention" ? "warning" : "accent"} />
        {o.reviewRequired ? <Badge label="Clinician review required" tone="warning" /> : null}
      </View>
      <Text style={txt(textStyles.body3, theme.text)}>{o.summary}</Text>

      {o.kind === "explanation" && o.items.map((item, i) => (
        <View key={`${item.title}-${i}`} style={{ gap: spacing[25] }}>
          <Text style={txt(textStyles.title3, theme.text)}>{item.title}</Text>
          <Text style={txt(textStyles.body6, theme.text)}>{item.body}</Text>
          {item.sourceIds.length ? <Text style={txt(textStyles.caption5, theme.textMuted)}>Sources: {item.sourceIds.join(", ")}</Text> : null}
        </View>
      ))}

      {o.kind === "lab_table" && o.items.map((item, i) => (
        <View key={`${item.name}-${i}`} style={{
          gap: spacing[25], borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
          borderTopColor: theme.border, paddingTop: i === 0 ? 0 : spacing[100],
        }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
            <Text style={[txt(textStyles.title3, theme.text), { flex: 1 }]}>{item.name}: {item.value} {item.unit}</Text>
            <Badge label={flagLabel(item.flag)} tone={flagTone(item.flag)} />
          </View>
          <Text style={txt(textStyles.body6, theme.textMuted)}>{item.plainLanguage}</Text>
        </View>
      ))}

      {o.kind === "visit_questions" && o.items.map((item, i) => (
        <View key={i} style={{ gap: spacing[25] }}>
          <Text style={txt(textStyles.title3, theme.text)}>{i + 1}. {item.question}</Text>
          <Text style={txt(textStyles.body6, theme.textMuted)}>Why ask: {item.why}</Text>
        </View>
      ))}

      {o.kind === "note_draft" && o.items.map((item, i) => (
        <View key={`${item.section}-${i}`} style={{ gap: spacing[25] }}>
          <Text style={txt(textStyles.title3, theme.text)}>{item.section}</Text>
          <Text style={txt(textStyles.body6, theme.text)}>{item.body}</Text>
        </View>
      ))}

      {o.kind === "abstention" ? (
        <Text style={txt(textStyles.body6, theme.textMuted)}>
          Reason: {titleCase(o.reason)}. Medora will not invent an answer without verified sources.
        </Text>
      ) : null}

      {o.sourceIds.length ? (
        <Text style={txt(textStyles.caption5, theme.textMuted)}>Source IDs: {o.sourceIds.join(", ")}</Text>
      ) : null}
      {o.limitations.length ? (
        <View style={{ gap: spacing[25] }}>
          <Text style={txt(textStyles.title4, theme.text)}>Limitations</Text>
          {o.limitations.map((l, i) => <Text key={i} style={txt(textStyles.body6, theme.textMuted)}>• {l}</Text>)}
        </View>
      ) : null}
    </Card>
  );
}

/* ---------------- LabTrendChart ---------------- */
export function LabTrendChart(props: {
  points: { label: string; value: number }[];
  referenceLow?: number; referenceHigh?: number; unit?: string; height?: number;
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(320);
  const height = props.height ?? 180;
  const pts = props.points.filter((p) => Number.isFinite(p.value));
  if (pts.length === 0) {
    return <EmptyState title="No trend yet" body="Confirmed values for this test will appear here as a chart." />;
  }
  const pad = spacing[300];
  const values = pts.map((p) => p.value);
  const lows = [Math.min(...values), props.referenceLow].filter((v): v is number => v !== undefined);
  const highs = [Math.max(...values), props.referenceHigh].filter((v): v is number => v !== undefined);
  let min = Math.min(...lows); let max = Math.max(...highs);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min; min -= span * 0.1; max += span * 0.1;
  const x = (i: number) => (pts.length === 1 ? width / 2 : pad + (i * (width - pad * 2)) / (pts.length - 1));
  const y = (v: number) => pad + ((max - v) / (max - min)) * (height - pad * 2);
  const line = pts.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  const summary = `Trend chart, ${pts.length} values${props.unit ? ` in ${props.unit}` : ""}, latest ${pts[pts.length - 1].value}`;
  return (
    <View onLayout={(e) => setWidth(Math.max(240, e.nativeEvent.layout.width))} accessibilityLabel={summary} accessibilityRole="image">
      <Svg width={width} height={height}>
        {props.referenceLow !== undefined && props.referenceHigh !== undefined ? (
          <Rect x={pad} y={y(props.referenceHigh)} width={Math.max(0, width - pad * 2)}
            height={Math.max(0, y(props.referenceLow) - y(props.referenceHigh))} fill={theme.success} opacity={0.14} />
        ) : null}
        {props.referenceLow !== undefined ? <Line x1={pad} x2={width - pad} y1={y(props.referenceLow)} y2={y(props.referenceLow)} stroke={theme.success} strokeWidth={1} strokeDasharray="4 4" /> : null}
        {props.referenceHigh !== undefined ? <Line x1={pad} x2={width - pad} y1={y(props.referenceHigh)} y2={y(props.referenceHigh)} stroke={theme.success} strokeWidth={1} strokeDasharray="4 4" /> : null}
        <Line x1={pad} x2={pad} y1={pad} y2={height - pad} stroke={theme.border} strokeWidth={1} />
        <Line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} stroke={theme.border} strokeWidth={1} />
        {pts.length > 1 ? <Polyline points={line} fill="none" stroke={theme.accent} strokeWidth={2.5} /> : null}
        {pts.map((p, i) => <Circle key={i} cx={x(i)} cy={y(p.value)} r={4} fill={theme.accent} />)}
      </Svg>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={txt(textStyles.caption5, theme.textMuted)}>{pts[0].label}: {pts[0].value}{props.unit ? ` ${props.unit}` : ""}</Text>
        <Text style={txt(textStyles.caption5, theme.textMuted)}>Latest {pts[pts.length - 1].label}: {pts[pts.length - 1].value}{props.unit ? ` ${props.unit}` : ""}</Text>
      </View>
      {props.referenceLow !== undefined || props.referenceHigh !== undefined ? (
        <Text style={txt(textStyles.caption5, theme.textMuted)}>
          Shaded band = printed reference range{props.referenceLow !== undefined ? ` from ${props.referenceLow}` : ""}{props.referenceHigh !== undefined ? ` to ${props.referenceHigh}` : ""}{props.unit ? ` ${props.unit}` : ""}. Deterministic check only — not a diagnosis.
        </Text>
      ) : (
        <Text style={txt(textStyles.caption5, theme.textMuted)}>No printed reference range was confirmed, so no range band is shown.</Text>
      )}
      <Text style={{ fontSize: typeScale.xs.fontSize, lineHeight: typeScale.xs.lineHeight, color: theme.textMuted }}>
        Values: {pts.map((p) => `${p.label} ${p.value}`).join(" · ")}
      </Text>
    </View>
  );
}

/* ---------------- ProgressBar ---------------- */
export function ProgressBar(props: { value: number; label?: string }) {
  const { theme } = useTheme();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(props.value) ? props.value : 0));
  return (
    <View style={{ gap: spacing[50] }}>
      {props.label ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.label} — {Math.round(clamped * 100)}%</Text> : null}
      <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
        style={{ height: spacing[75], borderRadius: radius.full, backgroundColor: theme.surfaceMuted, overflow: "hidden" }}>
        <View style={{ height: "100%", width: `${clamped * 100}%`, backgroundColor: theme.accent, borderRadius: radius.full }} />
      </View>
    </View>
  );
}

/* ---------------- ToggleRow ---------------- */
export function ToggleRow(props: {
  title: string; subtitle?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={{
      flexDirection: "row", alignItems: "center", gap: spacing[100], minHeight: minTouchTarget,
      backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing[200],
    }}>
      <View style={{ flex: 1, gap: spacing[25] }}>
        <Text style={txt(textStyles.title3, theme.text)}>{props.title}</Text>
        {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={props.title} accessibilityRole="switch" accessibilityState={{ checked: props.value, disabled: !!props.disabled }}
        value={props.value} onValueChange={props.onValueChange} disabled={props.disabled}
        trackColor={{ false: theme.border, true: theme.accent }} thumbColor={theme.surface}
      />
    </View>
  );
}

/* ---------------- SegmentedControl ---------------- */
export function SegmentedControl<T extends string>(props: {
  options: { label: string; value: T }[]; value: T; onChange: (v: T) => void; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  return (
    <View accessibilityLabel={props.accessibilityLabel} style={{
      flexDirection: "row", backgroundColor: theme.surfaceMuted, borderRadius: radius.md,
      padding: spacing[50], gap: spacing[50],
    }}>
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <Pressable key={opt.value} accessibilityRole="button" accessibilityLabel={opt.label}
            accessibilityState={{ selected }} onPress={() => props.onChange(opt.value)}
            style={({ pressed }) => ({
              flex: 1, minHeight: minTouchTarget, alignItems: "center", justifyContent: "center",
              borderRadius: radius.sm, paddingHorizontal: spacing[75],
              backgroundColor: selected ? theme.surface : "transparent", opacity: pressed ? 0.85 : 1,
            })}>
            <Text style={[txt(textStyles.body5, selected ? theme.text : theme.textMuted), { textAlign: "center" }]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

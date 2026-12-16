import React, { useEffect, useState } from "react";
import {
  AccessibilityInfo, ActivityIndicator, Animated, Image, Platform, Pressable, ScrollView, StyleSheet,
  Switch, Text, TextInput, View,
  type AccessibilityRole, type AccessibilityState, type ImageSourcePropType, type Insets,
  type StyleProp, type TextStyle, type ViewStyle,
} from "react-native";
import ReanimatedAnimated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { GlassContainer, GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useCanGoBack, useRouter, useSegments } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline, Rect } from "react-native-svg";
import { Icon, type IconName } from "./icons";
import { hapticLight, hapticSelection } from "./haptics";
import {
  contentMaxWidth, minTouchTarget, nestedRadius, radius, spacing, textStyles,
  type Theme,
} from "@medora/design-system";
import { DISCLAIMER } from "@medora/medical-policy";
import type { AiOutput } from "@medora/contracts";
import { useTheme } from "../theme/ThemeProvider";
import { flagLabel, flagTone, titleCase } from "../features/format";

/* ---------------- shared helpers ---------------- */
/* Manrope weights loaded in app/_layout; unknown family falls back to system font. */
function fontFor(weight?: string): string {
  if (weight === "600" || weight === "700") return "Manrope_600SemiBold";
  if (weight === "500") return "Manrope_500Medium";
  return "Manrope_400Regular";
}
function txt(style: { fontSize: number; lineHeight: number; fontWeight: string }, color: string): TextStyle {
  return { fontSize: style.fontSize, lineHeight: style.lineHeight, fontWeight: style.fontWeight as TextStyle["fontWeight"], fontFamily: fontFor(style.fontWeight), color };
}
/** English plural pick: plural(1, "value", "values") -> "1 value". */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${Math.abs(count) === 1 ? one : many}`;
}
/** Small uppercase overline label (12/500, tracked). */
function caps(color: string): TextStyle {
  return { ...txt(textStyles.caption4, color), letterSpacing: 0.6, textTransform: "uppercase" };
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

/* ---- Apple fluid press physics (Designing Fluid Interfaces) ---- */
/** Critically-damped-ish press spring: immediate pointer-down response, no lingering bounce. */
const PRESS_SPRING = { damping: 22, stiffness: 420, mass: 0.7 } as const;
const PRESS_SCALE = 0.97;

/**
 * Reanimated worklets need the native runtime; web/Jest keep the plain
 * Pressable opacity feedback so tests never touch the worklet engine.
 */
const SPRING_PRESS_ENABLED: boolean = (() => {
  try {
    if (typeof process !== "undefined" && process.env && process.env.JEST_WORKER_ID) return false;
  } catch { /* no process global: device runtime */ }
  return Platform.OS === "ios" || Platform.OS === "android";
})();

let reducedMotionCached = false;
let reducedMotionTracking = false;
function reducedMotionEnabled(): boolean {
  if (!reducedMotionTracking) {
    reducedMotionTracking = true;
    try {
      AccessibilityInfo.isReduceMotionEnabled()
        .then((v) => { reducedMotionCached = !!v; })
        .catch(() => undefined);
      AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => { reducedMotionCached = !!v; });
    } catch { /* unavailable: default to motion enabled */ }
  }
  return reducedMotionCached;
}

type SpringPressableProps = {
  children?: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  haptic?: "light" | "selection" | "none";
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  hitSlop?: number | Insets;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

function triggerHaptic(kind: SpringPressableProps["haptic"]): void {
  if (kind === "selection") hapticSelection();
  else if (kind !== "none") hapticLight();
}

const AnimatedPressable = ReanimatedAnimated.createAnimatedComponent(Pressable);

function NativeSpringPressable(props: SpringPressableProps) {
  const scale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: pressOpacity.value,
  }));
  const handlePressIn = () => {
    triggerHaptic(props.haptic);
    if (reducedMotionEnabled()) return;
    // `.set()` is the React Compiler-safe SharedValue writer (same native setter).
    scale.set(withSpring(PRESS_SCALE, PRESS_SPRING));
    pressOpacity.set(withSpring(0.9, PRESS_SPRING));
  };
  const handlePressOut = () => {
    scale.set(withSpring(1, PRESS_SPRING));
    pressOpacity.set(withSpring(1, PRESS_SPRING));
  };
  return (
    <AnimatedPressable
      accessibilityRole={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState}
      disabled={props.disabled}
      hitSlop={props.hitSlop}
      testID={props.testID}
      onPress={props.onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[props.style, animatedStyle]}
    >
      {props.children}
    </AnimatedPressable>
  );
}

function PlainPressable(props: SpringPressableProps) {
  return (
    <Pressable
      accessibilityRole={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState}
      disabled={props.disabled}
      hitSlop={props.hitSlop}
      testID={props.testID}
      onPress={() => { triggerHaptic(props.haptic); props.onPress?.(); }}
      style={({ pressed }) => [props.style, { opacity: pressed ? 0.86 : 1 }]}
    >
      {props.children}
    </Pressable>
  );
}

/**
 * Pressable with Apple fluid-interface feedback: scale spring on pointer-down
 * (immediate, interruptible) + causal haptic on the same frame. Falls back to
 * an opacity press on web/Jest.
 */
function SpringPressable(props: SpringPressableProps) {
  return SPRING_PRESS_ENABLED ? <NativeSpringPressable {...props} /> : <PlainPressable {...props} />;
}

/** Semantic tone palette (soft fill + crisp fg + border). */
export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";
export type BadgeTone = Tone;
export type CardVariant = "default" | "muted" | "accent" | "warning" | "danger" | "elevated";

type ToneSet = { fg: string; soft: string; border: string };
function toneSet(theme: Theme, tone: Tone = "neutral"): ToneSet {
  switch (tone) {
    case "accent": return { fg: theme.accent, soft: theme.accentSoft, border: theme.accent };
    case "success": return { fg: theme.success, soft: theme.successSoft, border: theme.success };
    case "warning": return { fg: theme.warning, soft: theme.warningSoft, border: theme.warning };
    case "danger": return { fg: theme.danger, soft: theme.dangerSoft, border: theme.danger };
    case "info": return { fg: theme.accent, soft: theme.accentSoft, border: theme.accent };
    default: return { fg: theme.textMuted, soft: theme.surfaceMuted, border: theme.border };
  }
}
function toneIcon(tone: Tone): IconName {
  switch (tone) {
    case "warning": return "warning";
    case "danger": return "alert-circle";
    case "success": return "check-circle";
    case "accent": return "shield";
    case "info": return "info";
    default: return "info";
  }
}
function cardPalette(theme: Theme, variant: CardVariant): { bg: string; border: string } {
  switch (variant) {
    case "muted": return { bg: theme.surfaceMuted, border: theme.border };
    case "accent": return { bg: theme.accentSoft, border: theme.accent };
    case "warning": return { bg: theme.warningSoft, border: theme.warning };
    case "danger": return { bg: theme.dangerSoft, border: theme.danger };
    case "elevated": return { bg: theme.surfaceElevated, border: theme.border };
    default: return { bg: theme.surface, border: theme.border };
  }
}

/** Concentric inner radius for content nested inside a 20pt (`2xl`) card. */
const CARD_INNER_RADIUS = nestedRadius(radius["2xl"], spacing[75]);

/* ---------------- Liquid Glass (Apple iOS 26) ---------------- */
/**
 * Native Liquid Glass is only exposed on iOS 26+ (and only when the user has
 * not limited the effect). The probe is cached because it is a static
 * platform capability, never per-screen state.
 */
let liquidGlassProbe: boolean | null = null;
function liquidGlassEnabled(): boolean {
  if (liquidGlassProbe === null) {
    try {
      liquidGlassProbe = Platform.OS === "ios" && isLiquidGlassAvailable();
    } catch {
      liquidGlassProbe = false;
    }
  }
  return liquidGlassProbe;
}

export type GlassEdge = "all" | "top" | "none";

/**
 * Frosted surface primitive. On iOS 26+ where Liquid Glass is available this
 * renders the real native `GlassView` (system refraction + specular rim);
 * everywhere else (web, Android, older iOS, Jest) it falls back to a crisp
 * frosted View built from the `glassSurface` / `glassBorder` tokens.
 */
export function GlassSurface(props: {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glassStyle?: "clear" | "regular" | "none";
  interactive?: boolean;
  tintColor?: string;
  edge?: GlassEdge;
  accessibilityLabel?: string;
}) {
  const { theme, scheme } = useTheme();
  const edge = props.edge ?? "all";
  if (liquidGlassEnabled()) {
    return (
      <GlassView
        glassEffectStyle={props.glassStyle ?? "regular"}
        isInteractive={!!props.interactive}
        tintColor={props.tintColor}
        colorScheme={scheme === "dark" ? "dark" : "light"}
        accessibilityLabel={props.accessibilityLabel}
        style={props.style as StyleProp<ViewStyle>}
      >
        {props.children}
      </GlassView>
    );
  }
  const fallbackEdge: ViewStyle =
    edge === "none"
      ? { borderWidth: 0 }
      : edge === "top"
        ? { borderWidth: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }
        : { borderWidth: 1, borderColor: theme.glassBorder };
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      style={[{ backgroundColor: theme.glassSurface, ...fallbackEdge }, props.style]}
    >
      {props.children}
    </View>
  );
}

/** Soft elevation for opaque content surfaces. Shadows only on light mode. */
function contentElevation(theme: Theme, scheme: "light" | "dark", elevated = false): ViewStyle {
  return {
    ...(scheme === "light"
      ? {
          shadowColor: theme.shadow,
          shadowOpacity: elevated ? 0.06 : 0.04,
          shadowRadius: elevated ? 16 : 12,
          shadowOffset: { width: 0, height: elevated ? 6 : 3 },
        }
      : {}),
    elevation: elevated ? 2 : 1,
  };
}

/**
 * Floating shadow for the non-glass fallback of the floating control layer.
 * Never applied to native `GlassView`: iOS 26 draws its own optical shadow
 * and specular rim (RN `shadow*` props trigger a native warning on glass).
 */
function floatingElevation(theme: Theme, scheme: "light" | "dark"): ViewStyle {
  return {
    ...(scheme === "light"
      ? {
          shadowColor: theme.shadow,
          shadowOpacity: 0.1,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 8 },
        }
      : {}),
    elevation: 6,
  };
}

/**
 * Groups adjacent floating glass controls so iOS 26 can merge/morph them.
 * Falls back to a plain View where Liquid Glass is unavailable.
 */
function GlassGroup(props: {
  children?: React.ReactNode; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; spacing?: number;
}) {
  if (liquidGlassEnabled()) {
    return (
      <GlassContainer spacing={props.spacing} accessibilityLabel={props.accessibilityLabel} style={props.style}>
        {props.children}
      </GlassContainer>
    );
  }
  return <View accessibilityLabel={props.accessibilityLabel} style={props.style}>{props.children}</View>;
}
function isImageSource(value: unknown): value is ImageSourcePropType {
  return typeof value === "number" || (typeof value === "object" && value !== null && "uri" in (value as object));
}

/* ---------------- Screen ---------------- */
const ROOT_TAB_KEYS = new Set([
  "(patient)",
  "(patient)/(tabs)",
  "(patient)/(tabs)/index",
  "(patient)/(tabs)/chat",
  "(patient)/(tabs)/records",
  "(patient)/(tabs)/profile",
  "(doctor)",
  "(doctor)/(tabs)",
  "(doctor)/(tabs)/index",
  "(doctor)/(tabs)/patients",
  "(doctor)/(tabs)/workspace",
  "(doctor)/(tabs)/settings",
  "(onboarding)/welcome",
]);

export function Screen(props: {
  title?: string; subtitle?: string; eyebrow?: string; children: React.ReactNode;
  scroll?: boolean; headerRight?: React.ReactNode;
  showBack?: boolean; back?: boolean;
  footer?: React.ReactNode; contentPadding?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const canGoBackNav = useCanGoBack();
  const segments = useSegments();
  const routeKey = segments.join("/");
  const isTabRoot = ROOT_TAB_KEYS.has(routeKey);
  const isIOS = Platform.OS === "ios";
  // iOS pushed sub-screens carry a real native iOS 26 transparent Stack header
  // (Apple circular Liquid Glass back button + progressive scroll-edge blur).
  // Tab roots and welcome are header-less, so `Screen` owns their layout.
  const hasNativeHeader = isIOS && !isTabRoot;
  const wantsBack = props.back ?? props.showBack ?? (!isTabRoot && canGoBackNav);
  const showBackButton = wantsBack && !hasNativeHeader;
  const scroll = props.scroll !== false;
  const liquid = liquidGlassEnabled();
  const topPad = isIOS
    ? scroll
      ? spacing[100] // ScrollView automatic inset clears the status bar / native nav bar
      : hasNativeHeader
        ? insets.top + 44 + spacing[100]
        : Math.max(insets.top + spacing[75], spacing[200])
    : Math.max(insets.top + spacing[75], spacing[200]);
  const bottomPad = props.footer
    ? Math.max(insets.bottom, spacing[100]) + 160
    : props.scroll === false
      ? Math.max(insets.bottom, spacing[200])
      : insets.bottom + spacing[900];
  const gutter = props.contentPadding ?? spacing[200];

  const header = props.title || props.eyebrow || showBackButton || props.headerRight ? (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
      {showBackButton ? (
        <GlassSurface
          glassStyle="regular"
          interactive
          edge="all"
          style={{
            width: 44,
            height: 44,
            borderRadius: radius.full,
            marginLeft: -spacing[100],
            marginTop: -spacing[75],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <SpringPressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={spacing[75]}
            haptic="light"
            onPress={() => router.back()}
            style={{
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radius.full,
            }}
          >
            <Icon name="caret-left" size={22} color={theme.text} />
          </SpringPressable>
        </GlassSurface>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
        {props.eyebrow ? <Text style={caps(theme.accent)}>{props.eyebrow}</Text> : null}
        {props.title ? (
          <Text accessibilityRole="header" style={txt(props.eyebrow ? textStyles.heading6 : textStyles.heading5, theme.text)}>
            {props.title}
          </Text>
        ) : null}
        {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
      </View>
      {props.headerRight ? (
        <GlassGroup style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          {props.headerRight}
        </GlassGroup>
      ) : null}
    </View>
  ) : null;

  const inner = (
    <View
      style={[
        {
          width: "100%",
          maxWidth: contentMaxWidth,
          alignSelf: "center",
          flex: scroll ? undefined : 1,
          paddingHorizontal: gutter,
          paddingTop: topPad,
          paddingBottom: bottomPad,
          gap: spacing[200],
        },
        props.style,
      ]}
    >
      {header}
      {props.children}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ flexGrow: 1 }}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {inner}
        </ScrollView>
      ) : inner}
      {props.footer ? (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: Math.max(insets.bottom, spacing[100]),
            paddingHorizontal: gutter,
            zIndex: 20,
          }}
        >
          <GlassSurface
            glassStyle="regular"
            edge="all"
            style={{
              width: "100%",
              maxWidth: contentMaxWidth,
              alignSelf: "center",
              borderRadius: radius["2xl"],
              padding: spacing[100],
              gap: spacing[75],
              ...(liquid ? {} : floatingElevation(theme, scheme)),
            }}
          >
            <View style={{ width: "100%", gap: spacing[75] }}>
              {props.footer}
            </View>
          </GlassSurface>
        </View>
      ) : null}
    </View>
  );
}

/* ---------------- HeroHeader / SummaryBanner ---------------- */
export function HeroHeader(props: {
  title: string; subtitle?: string; eyebrow?: string;
  icon?: IconName; tone?: Tone;
  badge?: string; badgeTone?: BadgeTone;
  meta?: (string | { label: string; value: string })[];
  action?: React.ReactNode;
  /** Flat/linen illustration rendered inside the hero card (image source or node). */
  illustration?: ImageSourcePropType | React.ReactNode;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme, scheme } = useTheme();
  const tone = props.tone ?? "accent";
  const t = toneSet(theme, tone);
  const meta = props.meta ?? [];
  const illustrationHeight = props.compact ? 152 : 186;
  const illustration = props.illustration
    ? isImageSource(props.illustration)
      ? (
        <View
          style={{
            width: "100%",
            height: illustrationHeight,
            borderRadius: CARD_INNER_RADIUS,
            overflow: "hidden",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: scheme === "dark" ? theme.borderStrong : theme.border,
            backgroundColor: theme.surfaceMuted,
          }}
        >
          <Image
            source={props.illustration}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={{ width: "100%", height: "100%" }}
          />
          {scheme === "dark" ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: "rgba(5, 9, 20, 0.18)",
              }}
            />
          ) : null}
        </View>
      )
      : <View style={{ borderRadius: CARD_INNER_RADIUS, overflow: "hidden" }}>{props.illustration as React.ReactNode}</View>
    : null;
  return (
    <View
      style={[
        {
          borderRadius: radius["2xl"],
          padding: spacing[300],
          gap: spacing[100],
          backgroundColor: theme.surfaceElevated,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.border,
          ...contentElevation(theme, scheme, true),
        },
        props.style,
      ]}
    >
      {illustration}
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
        {props.icon ? (
          <View style={{
            width: 44, height: 44, borderRadius: CARD_INNER_RADIUS, backgroundColor: t.soft,
            alignItems: "center", justifyContent: "center",
          }}>
            <Icon name={props.icon} size={22} color={t.fg} />
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
          {props.eyebrow ? <Text style={caps(t.fg)}>{props.eyebrow}</Text> : null}
          <Text accessibilityRole="header" style={txt(props.compact ? textStyles.heading6 : textStyles.heading5, theme.text)}>
            {props.title}
          </Text>
          {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
          {props.badge ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: spacing[50] }}>
              <Badge label={props.badge} tone={props.badgeTone ?? tone} />
            </View>
          ) : null}
        </View>
        {props.action ? <View style={{ alignSelf: "center", flexShrink: 0 }}>{props.action}</View> : null}
      </View>
      {meta.length ? (
        <View style={{
          flexDirection: "row", flexWrap: "wrap", gap: spacing[75],
          borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border,
          paddingTop: spacing[100], marginTop: spacing[100],
        }}>
          {meta.map((m, i) => {
            const label = typeof m === "string" ? m : `${m.label}: ${m.value}`;
            return (
              <View key={`${label}-${i}`} style={{
                paddingHorizontal: spacing[100], paddingVertical: spacing[25],
                borderRadius: radius.full, backgroundColor: theme.surfaceMuted,
                maxWidth: "100%",
              }}>
                <Text selectable numberOfLines={1} style={[txt(textStyles.caption5, theme.textMuted), { flexShrink: 1 }]}>{label}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function SummaryBanner(props: {
  title: string; subtitle?: string; eyebrow?: string;
  icon?: IconName; tone?: Tone;
  badge?: string; badgeTone?: BadgeTone;
  meta?: (string | { label: string; value: string })[];
  action?: React.ReactNode;
  illustration?: ImageSourcePropType | React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <HeroHeader {...props} compact />;
}

/* ---------------- Card ---------------- */
export function Card(props: {
  children: React.ReactNode; onPress?: () => void; accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  variant?: CardVariant; padding?: "sm" | "md" | "lg";
}) {
  const { theme, scheme } = useTheme();
  const variant = props.variant ?? "default";
  const pad = props.padding === "sm" ? spacing[100] : props.padding === "lg" ? spacing[300] : spacing[200];
  const palette = cardPalette(theme, variant);
  // Per Apple iOS 26 HIG, Liquid Glass belongs to the navigation/controls
  // layer, not flat content cards. Content keeps opaque elevated surfaces so
  // clinical text stays legible and optical refraction is visible as it scrolls
  // beneath the glass tab bar and floating controls.
  const elevated = variant === "elevated";
  const neutral = variant === "default" || elevated;
  const style: ViewStyle = {
    borderRadius: radius["2xl"],
    padding: pad,
    gap: spacing[100],
    backgroundColor: palette.bg,
    borderColor: palette.border,
    borderWidth: neutral ? StyleSheet.hairlineWidth : 1,
    ...(neutral ? contentElevation(theme, scheme, elevated) : {}),
  };
  const content = <>{props.children}</>;
  if (!props.onPress) return <View style={[style, props.style]}>{content}</View>;
  return (
    <SpringPressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel} onPress={props.onPress}
      haptic="light"
      style={[style, { minHeight: minTouchTarget }, props.style]}
    >{content}</SpringPressable>
  );
}

/* ---------------- Buttons ---------------- */
export function Button(props: {
  label: string; onPress?: () => void;
  variant?: "primary" | "secondary" | "tonal" | "ghost" | "danger";
  size?: "md" | "sm";
  icon?: IconName; iconPosition?: "leading" | "trailing";
  disabled?: boolean; loading?: boolean;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const variant = props.variant ?? "primary";
  const sm = props.size === "sm";
  const bg =
    variant === "primary" ? theme.accent
      : variant === "danger" ? theme.danger
        : variant === "tonal" ? theme.accentSoft
          : variant === "secondary" ? theme.surface
            : "transparent";
  const fg =
    variant === "primary" ? theme.onAccent
      : variant === "danger" ? theme.background
        : variant === "tonal" ? theme.accent
          : theme.text;
  const borderColor =
    variant === "secondary" ? theme.border
      : variant === "tonal" ? theme.accentSoft
        : "transparent";
  const borderWidth = variant === "secondary" || variant === "tonal" ? 1 : 0;
  const disabled = props.disabled || props.loading;
  const iconName = props.icon;
  const iconEl = iconName ? <Icon name={iconName} size={sm ? 16 : 18} color={fg} /> : null;
  return (
    <SpringPressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: !!disabled, busy: !!props.loading }}
      disabled={disabled} onPress={props.onPress} haptic="light"
      style={[{
        minHeight: minTouchTarget, borderRadius: radius.full, backgroundColor: bg,
        borderWidth, borderColor,
        alignItems: "center", justifyContent: "center",
        paddingHorizontal: sm ? spacing[200] : spacing[300],
        paddingVertical: spacing[100],
        opacity: disabled ? 0.45 : 1,
        flexDirection: "row", gap: spacing[75],
      }, props.style]}
    >
      {props.loading ? <ActivityIndicator color={fg} size="small" /> : null}
      {iconEl && props.iconPosition !== "trailing" ? iconEl : null}
      <Text style={[txt(sm ? textStyles.buttonSm : textStyles.buttonMd, fg), { textAlign: "center", flexShrink: 1 }]}>{props.label}</Text>
      {iconEl && props.iconPosition === "trailing" ? iconEl : null}
    </SpringPressable>
  );
}

export function IconButton(props: {
  icon: IconName; onPress?: () => void;
  variant?: "default" | "tonal" | "ghost" | "danger";
  accessibilityLabel: string;
  disabled?: boolean; loading?: boolean; selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const variant = props.variant ?? "default";
  const glassy = variant === "default";
  const bg =
    variant === "tonal" ? theme.accentSoft
      : variant === "danger" ? theme.dangerSoft
        : variant === "ghost" ? "transparent"
          : "transparent";
  const fg =
    variant === "tonal" ? theme.accent
      : variant === "danger" ? theme.danger
        : theme.text;
  const disabled = props.disabled || props.loading;
  return (
    <SpringPressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: !!disabled, busy: !!props.loading, selected: !!props.selected }}
      disabled={disabled} onPress={props.onPress} haptic="light"
      style={[{
        width: minTouchTarget, height: minTouchTarget, borderRadius: radius.full,
        alignItems: "center", justifyContent: "center",
        backgroundColor: props.selected ? theme.accentSoft : bg,
        opacity: disabled ? 0.45 : 1,
      }, props.style]}
    >
      {glassy && !props.selected ? (
        <GlassSurface glassStyle="regular" interactive edge="all" style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]} />
      ) : null}
      {props.loading
        ? <ActivityIndicator color={fg} size="small" />
        : <Icon name={props.icon} size={20} color={props.selected ? theme.accent : fg} />}
    </SpringPressable>
  );
}

/* ---------------- Chip / FilterChips ---------------- */
export function ActionChip(props: {
  label: string; selected?: boolean; onPress?: () => void;
  icon?: IconName; count?: number; disabled?: boolean;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const selected = !!props.selected;
  const fg = selected ? theme.onAccent : theme.text;
  const content = (
    <>
      {props.icon ? <Icon name={props.icon} size={16} color={fg} /> : null}
      <Text style={[txt(textStyles.body5, fg), { flexShrink: 1 }]}>{props.label}</Text>
      {props.count !== undefined ? (
        <Text style={txt(textStyles.caption5, selected ? theme.onAccent : theme.textMuted)}>{props.count}</Text>
      ) : null}
    </>
  );
  const contentStyle: ViewStyle = {
    minHeight: minTouchTarget,
    justifyContent: "center",
    paddingHorizontal: spacing[200],
    paddingVertical: spacing[75],
    flexDirection: "row",
    alignItems: "center",
    gap: spacing[50],
  };
  if (selected) {
    return (
      <SpringPressable
        accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityState={{ selected, disabled: !!props.disabled }}
        onPress={props.onPress} disabled={!props.onPress || props.disabled}
        haptic="selection"
        style={[{
          alignSelf: "flex-start",
          borderRadius: radius.full,
          backgroundColor: theme.accent,
          opacity: props.disabled ? 0.45 : 1,
        }, contentStyle, props.style]}
      >
        {content}
      </SpringPressable>
    );
  }
  return (
    <GlassSurface
      glassStyle="regular"
      interactive
      edge="all"
      style={[
        { alignSelf: "flex-start", borderRadius: radius.full, opacity: props.disabled ? 0.45 : 1 },
        props.style,
      ]}
    >
      <SpringPressable
        accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityState={{ selected, disabled: !!props.disabled }}
        onPress={props.onPress} disabled={!props.onPress || props.disabled}
        haptic="selection"
        style={contentStyle}
      >
        {content}
      </SpringPressable>
    </GlassSurface>
  );
}

/** Legacy chip — same signature as before, now rendered by ActionChip. */
export function Chip(props: { label: string; selected?: boolean; onPress?: () => void; accessibilityLabel?: string }) {
  return <ActionChip label={props.label} selected={props.selected} onPress={props.onPress} accessibilityLabel={props.accessibilityLabel} />;
}

export function FilterChips<T extends string>(props: {
  options: { label: string; value: T; count?: number; icon?: IconName }[];
  value: T; onChange: (v: T) => void;
  accessibilityLabel?: string; scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const scrollable = props.scrollable !== false;
  const chips = props.options.map((opt) => (
    <ActionChip
      key={opt.value}
      label={opt.label}
      icon={opt.icon}
      count={opt.count}
      selected={opt.value === props.value}
      onPress={() => props.onChange(opt.value)}
      accessibilityLabel={opt.label}
    />
  ));
  if (!scrollable) {
    return (
      <GlassGroup
        accessibilityLabel={props.accessibilityLabel}
        style={[{ flexDirection: "row", flexWrap: "wrap", gap: spacing[75] }, props.style]}
      >
        {chips}
      </GlassGroup>
    );
  }
  return (
    <ScrollView
      horizontal showsHorizontalScrollIndicator={false}
      accessibilityLabel={props.accessibilityLabel}
      style={props.style}
    >
      <GlassGroup style={{ flexDirection: "row", gap: spacing[75], paddingRight: spacing[200] }}>
        {chips}
      </GlassGroup>
    </ScrollView>
  );
}

/* ---------------- TextField ---------------- */
export function TextField(props: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string;
  error?: string; helper?: string; multiline?: boolean; secureTextEntry?: boolean;
  keyboardType?: "default" | "email-address" | "numeric" | "decimal-pad" | "phone-pad";
  autoCapitalize?: "none" | "sentences" | "words"; editable?: boolean; accessibilityLabel?: string;
  icon?: IconName;
  returnKeyType?: "default" | "done" | "go" | "next" | "search" | "send";
  onSubmitEditing?: () => void;
  autoCorrect?: boolean;
  maxLength?: number;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = props.error ? theme.danger : focused ? theme.focus : theme.border;
  // iOS clears single-line fields with a native ✕ button. Multiline composers
  // keep their own text so the control never fights the keyboard.
  const clearable = !props.multiline && !props.secureTextEntry && props.editable !== false;
  const isSearch = props.icon === "search";
  const isEmail = props.keyboardType === "email-address";
  const resolvedAutoCapitalize = props.autoCapitalize ?? (isEmail || isSearch ? "none" : "sentences");
  const resolvedReturnKey = props.returnKeyType ?? (isSearch ? "search" : props.multiline ? "default" : "done");
  return (
    <View style={{ gap: spacing[50] }}>
      <Text style={txt(textStyles.title4, theme.text)}>{props.label}</Text>
      <View style={{
        flexDirection: "row", alignItems: props.multiline ? "flex-start" : "center",
        gap: spacing[75],
        minHeight: props.multiline ? 96 : minTouchTarget,
        borderWidth: focused || props.error ? 2 : 1,
        borderColor,
        borderRadius: radius.md,
        backgroundColor: theme.surface,
        paddingHorizontal: spacing[200],
        paddingVertical: props.multiline ? spacing[100] : 0,
      }}>
        {props.icon ? (
          <View style={{ paddingTop: props.multiline ? spacing[25] : 0 }}>
            <Icon name={props.icon} size={18} color={focused ? theme.accent : theme.textMuted} />
          </View>
        ) : null}
        <TextInput
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          accessibilityState={{ disabled: props.editable === false }}
          value={props.value} onChangeText={props.onChangeText} placeholder={props.placeholder}
          placeholderTextColor={theme.textMuted} multiline={props.multiline}
          secureTextEntry={props.secureTextEntry} keyboardType={props.keyboardType ?? "default"}
          autoCapitalize={resolvedAutoCapitalize} editable={props.editable !== false}
          autoCorrect={props.autoCorrect ?? !(props.secureTextEntry || isSearch || isEmail)}
          returnKeyType={resolvedReturnKey}
          clearButtonMode={clearable ? "while-editing" : "never"}
          submitBehavior={props.multiline ? "newline" : "blurAndSubmit"}
          onSubmitEditing={props.onSubmitEditing}
          maxLength={props.maxLength}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          style={{
            flex: 1, minWidth: 0, minHeight: props.multiline ? 80 : minTouchTarget - spacing[50],
            color: theme.text,
            paddingVertical: props.multiline ? spacing[25] : spacing[100],
            paddingHorizontal: 0,
            textAlignVertical: props.multiline ? "top" : "center",
            ...txt(textStyles.body3, theme.text),
          }}
        />
      </View>
      {props.error ? <Text accessibilityRole="alert" style={txt(textStyles.caption4, theme.danger)}>{props.error}</Text>
        : props.helper ? <Text style={txt(textStyles.caption5, theme.textMuted)}>{props.helper}</Text> : null}
    </View>
  );
}

/* ---------------- SectionHeader / SectionTitle ---------------- */
export function SectionHeader(props: {
  title: string; subtitle?: string; overline?: string;
  count?: number | string; actionLabel?: string; onAction?: () => void;
  icon?: IconName; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ gap: spacing[25] }, props.style]}>
      {props.overline ? <Text style={caps(theme.textMuted)}>{props.overline}</Text> : null}
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
        <View style={{ flex: 1, gap: spacing[25] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
            {props.icon ? <Icon name={props.icon} size={18} color={theme.textMuted} /> : null}
            <Text accessibilityRole="header" style={[txt(textStyles.heading6, theme.text), { flexShrink: 1 }]}>{props.title}</Text>
            {props.count !== undefined ? (
              <View style={{
                paddingHorizontal: spacing[75], paddingVertical: spacing[25],
                borderRadius: radius.full, backgroundColor: theme.surfaceMuted,
                flexShrink: 0,
              }}>
                <Text style={[txt(textStyles.caption4, theme.textMuted), { fontVariant: ["tabular-nums"] }]}>{props.count}</Text>
              </View>
            ) : null}
          </View>
          {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
        </View>
        {props.actionLabel && props.onAction ? (
          <SpringPressable
            accessibilityRole="button" accessibilityLabel={props.actionLabel} onPress={props.onAction}
            haptic="light"
            style={{ minHeight: minTouchTarget, justifyContent: "center", paddingHorizontal: spacing[75], flexShrink: 0 }}
          >
            <Text numberOfLines={1} style={txt(textStyles.body5, theme.accent)}>{props.actionLabel}</Text>
          </SpringPressable>
        ) : null}
      </View>
    </View>
  );
}

/** Legacy section title — same signature as before, delegates to SectionHeader. */
export function SectionTitle(props: { title: string; subtitle?: string; actionLabel?: string; onAction?: () => void }) {
  return <SectionHeader title={props.title} subtitle={props.subtitle} actionLabel={props.actionLabel} onAction={props.onAction} />;
}

/* ---------------- MetricTile / MetricRow ---------------- */
export function MetricTile(props: {
  label: string; value: string | number; unit?: string; hint?: string;
  tone?: Tone; icon?: IconName; onPress?: () => void;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme, scheme } = useTheme();
  const tone = props.tone ?? "neutral";
  const t = toneSet(theme, tone);
  const valueColor = tone === "neutral" ? theme.text : t.fg;
  const content = (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[50] }}>
        {props.icon ? <Icon name={props.icon} size={16} color={t.fg} /> : null}
        <Text numberOfLines={1} style={[caps(theme.textMuted), { flexShrink: 1 }]}>{props.label}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing[50], flexWrap: "wrap" }}>
        <Text style={[txt(textStyles.heading5, valueColor), { fontVariant: ["tabular-nums"] }]}>{props.value}</Text>
        {props.unit ? <Text style={txt(textStyles.caption5, theme.textMuted)}>{props.unit}</Text> : null}
      </View>
      {props.hint ? <Text numberOfLines={2} style={txt(textStyles.caption5, theme.textMuted)}>{props.hint}</Text> : null}
    </>
  );
  const neutral = tone === "neutral";
  const style: ViewStyle = {
    flex: 1,
    minWidth: 120,
    maxWidth: "100%",
    gap: spacing[50],
    borderRadius: radius.xl,
    padding: spacing[200],
    borderWidth: neutral ? StyleSheet.hairlineWidth : 1,
    borderColor: neutral ? theme.border : t.border,
    backgroundColor: neutral ? theme.surface : t.soft,
    ...(neutral ? contentElevation(theme, scheme) : {}),
  };
  const body = content;
  if (!props.onPress) return <View style={[style, props.style]}>{body}</View>;
  return (
    <SpringPressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? `${props.label}: ${props.value}${props.unit ? ` ${props.unit}` : ""}`}
      onPress={props.onPress}
      haptic="light"
      style={[style, { minHeight: minTouchTarget }, props.style]}
    >
      {body}
    </SpringPressable>
  );
}

export function MetricRow(props: {
  items: { label: string; value: string | number; unit?: string; hint?: string; tone?: Tone; icon?: IconName; onPress?: () => void }[];
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ flexDirection: "row", flexWrap: "wrap", gap: spacing[100] }, props.style]}>
      {props.items.map((item, i) => (
        <MetricTile
          key={`${item.label}-${i}`}
          label={item.label} value={item.value} unit={item.unit} hint={item.hint}
          tone={item.tone} icon={item.icon} onPress={item.onPress}
        />
      ))}
    </View>
  );
}

/* ---------------- ListItem / ListRow ---------------- */
export function ListItem(props: {
  title: string; subtitle?: string; meta?: string;
  icon?: IconName; iconTone?: Tone;
  badge?: string; badgeTone?: BadgeTone;
  right?: React.ReactNode; onPress?: () => void;
  accessibilityLabel?: string; showChevron?: boolean;
  variant?: "default" | "muted";
  /** Renders `meta` as copyable text. Use for ids, hashes and timestamps;
   *  omit it on rows whose title/subtitle carry the data and the row is tappable. */
  selectableMeta?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme, scheme } = useTheme();
  const t = toneSet(theme, props.iconTone ?? "accent");
  const showChevron = props.onPress && (props.showChevron ?? props.right === undefined);
  const content = (
    <>
      {props.icon ? (
        <View style={{
          width: 40, height: 40, borderRadius: radius.md, flexShrink: 0,
          backgroundColor: props.iconTone && props.iconTone !== "accent" ? t.soft : theme.surfaceMuted,
          alignItems: "center", justifyContent: "center",
        }}>
          <Icon name={props.icon} size={20} color={props.iconTone ? t.fg : theme.textMuted} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
          <Text numberOfLines={2} style={[txt(textStyles.title3, theme.text), { flexShrink: 1 }]}>{props.title}</Text>
          {props.badge ? <Badge label={props.badge} tone={props.badgeTone ?? "neutral"} /> : null}
        </View>
        {props.subtitle ? <Text numberOfLines={3} style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
        {props.meta ? <Text selectable={props.selectableMeta} numberOfLines={2} style={txt(textStyles.caption5, theme.textMuted)}>{props.meta}</Text> : null}
      </View>
      {props.right !== undefined || showChevron ? (
        <View style={{ flexShrink: 0, maxWidth: "45%" }}>
          {props.right ?? <Icon name="caret-right" size={18} color={theme.textMuted} />}
        </View>
      ) : null}
    </>
  );
  const style: ViewStyle = {
    flexDirection: "row", alignItems: "center", gap: spacing[100],
    minHeight: minTouchTarget,
    backgroundColor: props.variant === "muted" ? theme.surfaceMuted : theme.surface,
    borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg, padding: spacing[200],
    ...(props.variant === "muted" ? {} : contentElevation(theme, scheme)),
  };
  if (!props.onPress) return <View style={[style, props.style]}>{content}</View>;
  return (
    <SpringPressable
      accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.title}
      onPress={props.onPress}
      haptic="light"
      style={[style, props.style]}
    >{content}</SpringPressable>
  );
}

/** Legacy list row — same signature as before, delegates to ListItem. */
export function ListRow(props: {
  title: string; subtitle?: string; meta?: string; onPress?: () => void;
  right?: React.ReactNode; accessibilityLabel?: string;
}) {
  return (
    <ListItem
      title={props.title} subtitle={props.subtitle} meta={props.meta}
      onPress={props.onPress} right={props.right} accessibilityLabel={props.accessibilityLabel}
    />
  );
}

/* ---------------- Badge ---------------- */
export function Badge(props: {
  label: string; tone?: BadgeTone; icon?: IconName; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const tone = props.tone ?? "neutral";
  const t = toneSet(theme, tone);
  return (
    <View style={[{
      alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: spacing[50],
      flexShrink: 1, maxWidth: "100%",
      borderWidth: 1, borderColor: t.border, borderRadius: radius.full,
      paddingHorizontal: spacing[100], paddingVertical: spacing[25],
      backgroundColor: t.soft,
    }, props.style]}>
      {props.icon ? <Icon name={props.icon} size={12} color={t.fg} /> : null}
      <Text style={[txt(textStyles.caption4, t.fg), { flexShrink: 1 }]}>{props.label}</Text>
    </View>
  );
}

/* ---------------- Banner / InlineAlert ---------------- */
export function Banner(props: {
  tone?: Tone; title?: string; body?: string; children?: React.ReactNode;
  icon?: IconName; actionLabel?: string; onAction?: () => void;
  action?: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const tone = props.tone ?? "info";
  const t = toneSet(theme, tone);
  const alerting = tone === "warning" || tone === "danger";
  return (
    <View
      accessibilityRole={alerting ? "alert" : "text"}
      style={[{
        flexDirection: "row", gap: spacing[100],
        backgroundColor: t.soft, borderColor: t.border, borderWidth: 1,
        borderRadius: radius.lg, padding: spacing[200],
      }, props.style]}
    >
      <View style={{ paddingTop: spacing[25], flexShrink: 0 }}>
        <Icon name={props.icon ?? toneIcon(tone)} size={20} color={t.fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: spacing[50] }}>
        {props.title ? <Text style={txt(textStyles.title3, theme.text)}>{props.title}</Text> : null}
        {props.body ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.body}</Text> : null}
        {props.children}
        {props.actionLabel && props.onAction ? (
          <SpringPressable
            accessibilityRole="button" accessibilityLabel={props.actionLabel} onPress={props.onAction}
            haptic="light"
            style={{ alignSelf: "flex-start", minHeight: minTouchTarget, justifyContent: "center" }}
          >
            <Text style={txt(textStyles.body5, t.fg)}>{props.actionLabel}</Text>
          </SpringPressable>
        ) : null}
        {props.action}
      </View>
    </View>
  );
}

export function InlineAlert(props: {
  tone?: Tone; title?: string; body?: string;
  actionLabel?: string; onAction?: () => void;
  icon?: IconName; style?: StyleProp<ViewStyle>;
}) {
  return <Banner {...props} />;
}

/* ---------------- StepIndicator ---------------- */
export function StepIndicator(props: {
  steps: number; current: number; label?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const total = Math.max(1, Math.floor(props.steps));
  const current = Math.max(0, Math.min(total - 1, Math.floor(props.current)));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={props.label ?? "Step progress"}
      accessibilityValue={{ min: 0, max: total, now: current + 1 }}
      style={[{ gap: spacing[50] }, props.style]}
    >
      <View style={{ flexDirection: "row", gap: spacing[50] }}>
        {Array.from({ length: total }).map((_, i) => (
          <View
            key={i}
            style={{
              flex: 1, height: 4, borderRadius: radius.full,
              backgroundColor: i <= current ? theme.accent : theme.surfaceMuted,
            }}
          />
        ))}
      </View>
      <Text style={txt(textStyles.caption5, theme.textMuted)}>{`Step ${current + 1} of ${total}`}</Text>
    </View>
  );
}

/* ---------------- EmptyState / ErrorState ---------------- */
export function EmptyState(props: {
  title: string; body?: string; actionLabel?: string; onAction?: () => void;
  secondaryActionLabel?: string; onSecondaryAction?: () => void;
  icon?: IconName; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Card style={[{ alignItems: "center", paddingVertical: spacing[300], gap: spacing[100] }, props.style]}>
      {props.icon ? (
        <View style={{
          width: 56, height: 56, borderRadius: radius.full, backgroundColor: theme.surfaceMuted,
          alignItems: "center", justifyContent: "center", marginBottom: spacing[50],
        }}>
          <Icon name={props.icon} size={24} color={theme.textMuted} />
        </View>
      ) : null}
      <Text accessibilityRole="header" style={[txt(textStyles.title2, theme.text), { textAlign: "center" }]}>{props.title}</Text>
      {props.body ? <Text style={[txt(textStyles.body6, theme.textMuted), { textAlign: "center" }]}>{props.body}</Text> : null}
      {props.actionLabel && props.onAction ? (
        <Button label={props.actionLabel} variant="secondary" onPress={props.onAction} style={{ marginTop: spacing[75] }} />
      ) : null}
      {props.secondaryActionLabel && props.onSecondaryAction ? (
        <Button label={props.secondaryActionLabel} variant="ghost" onPress={props.onSecondaryAction} />
      ) : null}
    </Card>
  );
}

export function ErrorState(props: { title?: string; body?: string; onRetry?: () => void }) {
  const { theme } = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: theme.dangerSoft, borderColor: theme.danger, borderWidth: 1,
        borderRadius: radius.lg, padding: spacing[200], gap: spacing[100],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
        <Icon name="alert-circle" size={20} color={theme.danger} />
        <Text style={[txt(textStyles.title2, theme.danger), { flex: 1, minWidth: 0 }]}>{props.title ?? "Something went wrong"}</Text>
      </View>
      {props.body ? <Text style={txt(textStyles.body6, theme.text)}>{props.body}</Text> : null}
      {props.onRetry ? <Button label="Try again" variant="secondary" icon="refresh" onPress={props.onRetry} /> : null}
    </View>
  );
}

/* ---------------- Skeleton ---------------- */
export function Skeleton(props: { height?: number; width?: number | `${number}%`; label?: string; radius?: number }) {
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
      style={{
        height: props.height ?? 20, width: props.width ?? "100%",
        borderRadius: props.radius ?? radius.md, backgroundColor: theme.surfaceMuted, opacity,
      }}
    />
  );
}

export function SkeletonCard(props: { lines?: number; icon?: boolean; style?: StyleProp<ViewStyle> }) {
  const lines = props.lines ?? 3;
  return (
    <Card style={props.style}>
      {props.icon ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
          <Skeleton height={40} width={40} radius={radius.md} />
          <View style={{ flex: 1, gap: spacing[50] }}>
            <Skeleton height={14} width="55%" />
            <Skeleton height={12} width="35%" />
          </View>
        </View>
      ) : null}
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} height={i === 0 ? 18 : 14} width={i === lines - 1 ? "62%" : "100%"} />
      ))}
    </Card>
  );
}

/* ---------------- Divider ---------------- */
export function Divider(props: { label?: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  if (!props.label) {
    return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border }, props.style]} />;
  }
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: spacing[100] }, props.style]}>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.border }} />
      <Text style={caps(theme.textMuted)}>{props.label}</Text>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.border }} />
    </View>
  );
}

/* ---------------- Disclaimer ---------------- */
export function Disclaimer(props: { compact?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="text" style={{
      flexDirection: "row", gap: spacing[75], alignItems: "flex-start",
      backgroundColor: theme.surfaceMuted, borderRadius: radius.md,
      paddingHorizontal: spacing[200], paddingVertical: props.compact ? spacing[75] : spacing[100],
    }}>
      <View style={{ paddingTop: spacing[25] }}>
        <Icon name="shield" size={14} color={theme.textMuted} />
      </View>
      <Text style={[txt(props.compact ? textStyles.caption5 : textStyles.body6, theme.textMuted), { flex: 1 }]}>{DISCLAIMER}</Text>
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
        <Badge
          label={o.kind === "abstention" ? "No verified answer" : "AI-generated, review required"}
          tone={o.kind === "abstention" ? "warning" : "accent"}
          icon={o.kind === "abstention" ? "warning" : "sparkle"}
        />
        {o.reviewRequired ? <Badge label="Clinician review required" tone="warning" icon="shield" /> : null}
      </View>
      <Text style={txt(textStyles.body3, theme.text)}>{o.summary}</Text>

      {o.kind === "explanation" && o.items.map((item, i) => (
        <View key={`${item.title}-${i}`} style={{ gap: spacing[25] }}>
          <Text style={txt(textStyles.title3, theme.text)}>{item.title}</Text>
          <Text style={txt(textStyles.body6, theme.text)}>{item.body}</Text>
          {item.sourceIds.length ? <Text selectable style={txt(textStyles.caption5, theme.textMuted)}>Sources: {item.sourceIds.join(", ")}</Text> : null}
        </View>
      ))}

      {o.kind === "lab_table" && o.items.map((item, i) => (
        <View key={`${item.name}-${i}`} style={{
          gap: spacing[50], borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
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
        <Text selectable style={txt(textStyles.caption5, theme.textMuted)}>Source IDs: {o.sourceIds.join(", ")}</Text>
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
        {pts.length > 1 ? <Polyline points={line} fill="none" stroke={theme.accent} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /> : null}
        {pts.map((p, i) => <Circle key={i} cx={x(i)} cy={y(p.value)} r={4} fill={theme.accent} />)}
      </Svg>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={txt(textStyles.caption5, theme.textMuted)}>{pts[0].label}: {pts[0].value}{props.unit ? ` ${props.unit}` : ""}</Text>
        <Text style={txt(textStyles.caption5, theme.textMuted)}>Latest {pts[pts.length - 1].label}: {pts[pts.length - 1].value}{props.unit ? ` ${props.unit}` : ""}</Text>
      </View>
      {props.referenceLow !== undefined || props.referenceHigh !== undefined ? (
        <Text style={txt(textStyles.caption5, theme.textMuted)}>
          Shaded band = printed reference range{props.referenceLow !== undefined ? ` from ${props.referenceLow}` : ""}{props.referenceHigh !== undefined ? ` to ${props.referenceHigh}` : ""}{props.unit ? ` ${props.unit}` : ""}. Deterministic check only, not a diagnosis.
        </Text>
      ) : (
        <Text style={txt(textStyles.caption5, theme.textMuted)}>No printed reference range was confirmed, so no range band is shown.</Text>
      )}
      <Text style={txt(textStyles.caption5, theme.textMuted)}>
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
      {props.label ? (
        <Text style={[txt(textStyles.body6, theme.textMuted), { fontVariant: ["tabular-nums"] }]}>
          {props.label} · {Math.round(clamped * 100)}%
        </Text>
      ) : null}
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
  icon?: IconName;
}) {
  const { theme } = useTheme();
  return (
    <View style={{
      flexDirection: "row", alignItems: "center", gap: spacing[100], minHeight: minTouchTarget,
      backgroundColor: theme.surface, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.lg, padding: spacing[200],
    }}>
      {props.icon ? (
        <View style={{
          width: 40, height: 40, borderRadius: CARD_INNER_RADIUS, backgroundColor: theme.surfaceMuted,
          alignItems: "center", justifyContent: "center",
        }}>
          <Icon name={props.icon} size={20} color={theme.textMuted} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: spacing[25] }}>
        <Text style={txt(textStyles.title3, theme.text)}>{props.title}</Text>
        {props.subtitle ? <Text style={txt(textStyles.body6, theme.textMuted)}>{props.subtitle}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={props.title} accessibilityRole="switch" accessibilityState={{ checked: props.value, disabled: !!props.disabled }}
        value={props.value} onValueChange={(next) => { hapticSelection(); props.onValueChange(next); }} disabled={props.disabled}
        trackColor={{ false: theme.borderStrong, true: theme.accent }} thumbColor={theme.surface}
      />
    </View>
  );
}

/* ---------------- SegmentedControl ---------------- */
export function SegmentedControl<T extends string>(props: {
  options: { label: string; value: T; icon?: IconName }[]; value: T; onChange: (v: T) => void; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const segmentRadius = nestedRadius(radius.xl, spacing[50]);
  return (
    <View accessibilityLabel={props.accessibilityLabel} style={{
      flexDirection: "row", backgroundColor: theme.surfaceMuted, borderRadius: radius.xl,
      padding: spacing[50], gap: spacing[50],
      borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border,
    }}>
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <SpringPressable key={opt.value} accessibilityRole="button" accessibilityLabel={opt.label}
            accessibilityState={{ selected }} haptic="selection" onPress={() => props.onChange(opt.value)}
            style={{
              flex: 1, flexShrink: 1, minWidth: 0, minHeight: minTouchTarget, alignItems: "center", justifyContent: "center",
              flexDirection: "row", gap: spacing[50],
              borderRadius: segmentRadius, paddingHorizontal: spacing[75],
              backgroundColor: selected ? theme.surface : "transparent",
              borderWidth: selected ? StyleSheet.hairlineWidth : 0, borderColor: theme.border,
            }}>
            {opt.icon ? <Icon name={opt.icon} size={16} color={selected ? theme.text : theme.textMuted} /> : null}
            <Text style={[txt(textStyles.body5, selected ? theme.text : theme.textMuted), { textAlign: "center", flexShrink: 1 }]}>{opt.label}</Text>
          </SpringPressable>
        );
      })}
    </View>
  );
}

/* ---------------- GlassTabBar (Liquid Glass bottom bar) ---------------- */
export interface GlassTabBarProps {
  state: { index: number; routes: { key: string; name: string }[] };
  descriptors: Record<string, { options: Record<string, any> }>;
  emitter: { emit: (event: Record<string, unknown>) => { defaultPrevented?: boolean } | undefined };
  navigateToTab: (routeKey: string) => void;
  insets?: { top: number; bottom: number; left: number; right: number };
}

/**
 * Floating Liquid Glass tab bar used on web and Android (and older iOS).
 * On iOS 26+ the patient and doctor tab groups render Expo Router's real
 * `NativeTabs` (system `UITabBarController` Liquid Glass), while sub-screens
 * live in the parent Stack. This bar keeps the JS tab navigator fallback with
 * the same native GlassView treatment.
 */
export function GlassTabBar(props: GlassTabBarProps) {
  const { theme } = useTheme();
  const fallbackInsets = useSafeAreaInsets();
  const insets = props.insets ?? fallbackInsets;
  const focusedKey = props.state.routes[props.state.index]?.key;
  const routes = props.state.routes.filter((route) => {
    const options = props.descriptors[route.key]?.options ?? {};
    if (typeof options.tabBarButton === "function") return false;
    const itemStyle = StyleSheet.flatten(options.tabBarItemStyle as StyleProp<ViewStyle>);
    return itemStyle?.display !== "none";
  });
  return (
    <View
      style={{
        backgroundColor: "transparent",
        paddingHorizontal: spacing[200],
        paddingTop: spacing[75],
        paddingBottom: Math.max(insets.bottom, spacing[100]),
      }}
    >
      <GlassSurface
        glassStyle="regular"
        interactive
        edge="all"
        style={{
          flexDirection: "row",
          alignItems: "center",
          width: "100%",
          maxWidth: contentMaxWidth,
          alignSelf: "center",
          borderRadius: radius.full,
          padding: spacing[50],
          gap: spacing[25],
        }}
      >
        {routes.map((route) => {
          const options = props.descriptors[route.key]?.options ?? {};
          const focused = route.key === focusedKey;
          const color = focused ? theme.accent : theme.textMuted;
          const title = typeof options.title === "string" ? options.title : route.name;
          const onPress = () => {
            const event = props.emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !event?.defaultPrevented) props.navigateToTab(route.key);
          };
          return (
            <SpringPressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? title}
              onPress={onPress}
              haptic="selection"
              style={{
                flex: 1,
                minHeight: minTouchTarget,
                alignItems: "center",
                justifyContent: "center",
                gap: spacing[25],
                paddingVertical: spacing[50],
                paddingHorizontal: spacing[50],
                borderRadius: radius.full,
                backgroundColor: focused ? theme.accentSoft : "transparent",
              }}
            >
              {typeof options.tabBarIcon === "function"
                ? options.tabBarIcon({ focused, color, size: 20 })
                : null}
              <Text numberOfLines={1} style={[txt(textStyles.caption5, color), { textAlign: "center" }]}>{title}</Text>
            </SpringPressable>
          );
        })}
      </GlassSurface>
    </View>
  );
}

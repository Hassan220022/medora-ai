import React from "react";
import { Platform, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Line, Path, Polyline, Rect } from "react-native-svg";
import { lightTheme } from "@medora/design-system";

/**
 * Apple SF Symbols on iOS (expo-symbols native SymbolView), with the original
 * Phosphor-style stroke glyphs kept as the crisp fallback for Android, web,
 * Jest, and older iOS builds where the SymbolModule is unavailable.
 *
 * One grid (24x24), one stroke weight (1.75), round caps + joins, no fills
 * except intentional dots. Every alias of a legacy name is preserved.
 */
export type IconName =
  // Navigation & chrome
  | "house"
  | "home"
  | "chat"
  | "records"
  | "profile"
  | "patients"
  | "queue"
  | "workspace"
  | "settings"
  | "caret-left"
  | "caret-right"
  | "chevron-down"
  | "close"
  | "plus"
  | "check"
  | "search"
  | "filter"
  | "menu"
  | "external-link"
  | "copy"
  | "share"
  | "download"
  | "upload"
  | "trash"
  | "edit"
  | "refresh"
  // Clinical & health
  | "heart-pulse"
  | "lab"
  | "pill"
  | "stethoscope"
  | "clipboard"
  | "document"
  | "scan"
  | "camera"
  | "calendar"
  | "clock"
  | "user"
  | "users"
  | "building"
  | "book"
  | "note"
  | "export"
  | "timeline"
  | "checklist"
  // AI, trust & security
  | "sparkle"
  | "shield"
  | "lock"
  | "unlock"
  | "key"
  | "wifi-off"
  | "cpu"
  | "database"
  | "warning"
  | "info"
  | "check-circle"
  | "alert-circle"
  | "eye"
  | "globe"
  | "mic"
  | "send";

type StrokeProps = {
  stroke: string;
  strokeWidth: number;
  strokeLinecap: "round";
  strokeLinejoin: "round";
  fill: "none";
};

function Glyph({ name, s }: { name: IconName; s: StrokeProps }): React.ReactElement {
  switch (name) {
    /* ---------- Navigation & chrome ---------- */
    case "house":
    case "home":
      return <Path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" {...s} />;
    case "chat":
      return (
        <>
          <Path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.34-3.86-.94L3.5 21l1.44-4.86A8.5 8.5 0 1 1 21 12z" {...s} />
          <Line x1="8.5" y1="10.5" x2="15.5" y2="10.5" {...s} />
          <Line x1="8.5" y1="14" x2="13" y2="14" {...s} />
        </>
      );
    case "records":
      return <Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" {...s} />;
    case "profile":
    case "user":
      return (
        <>
          <Circle cx="12" cy="8.5" r="3.5" {...s} />
          <Path d="M5 19.5a7 7 0 0 1 14 0" {...s} />
        </>
      );
    case "patients":
    case "users":
      return (
        <>
          <Circle cx="9.5" cy="8.5" r="3.2" {...s} />
          <Path d="M3.5 19.5a6 6 0 0 1 12 0" {...s} />
          <Circle cx="17" cy="9.5" r="2.3" {...s} />
          <Path d="M17.5 14.5a4.5 4.5 0 0 1 3.5 4.5" {...s} />
        </>
      );
    case "queue":
      return (
        <>
          <Circle cx="6" cy="7" r="1.4" {...s} />
          <Line x1="10.5" y1="7" x2="20" y2="7" {...s} />
          <Circle cx="6" cy="12" r="1.4" {...s} />
          <Line x1="10.5" y1="12" x2="20" y2="12" {...s} />
          <Circle cx="6" cy="17" r="1.4" {...s} />
          <Line x1="10.5" y1="17" x2="16" y2="17" {...s} />
        </>
      );
    case "workspace":
      return (
        <>
          <Rect x="3.5" y="3.5" width="7" height="7" rx="1.6" {...s} />
          <Rect x="13.5" y="3.5" width="7" height="7" rx="1.6" {...s} />
          <Rect x="3.5" y="13.5" width="7" height="7" rx="1.6" {...s} />
          <Rect x="13.5" y="13.5" width="7" height="7" rx="1.6" {...s} />
        </>
      );
    case "settings":
      return (
        <>
          <Circle cx="12" cy="12" r="3" {...s} />
          <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" {...s} />
        </>
      );
    case "caret-left":
      return <Polyline points="15 18 9 12 15 6" {...s} />;
    case "caret-right":
      return <Polyline points="9 18 15 12 9 6" {...s} />;
    case "chevron-down":
      return <Polyline points="6 9 12 15 18 9" {...s} />;
    case "close":
      return (
        <>
          <Line x1="6" y1="6" x2="18" y2="18" {...s} />
          <Line x1="18" y1="6" x2="6" y2="18" {...s} />
        </>
      );
    case "plus":
      return (
        <>
          <Line x1="12" y1="5" x2="12" y2="19" {...s} />
          <Line x1="5" y1="12" x2="19" y2="12" {...s} />
        </>
      );
    case "check":
      return <Polyline points="20 6.5 9.5 17 4 11.5" {...s} />;
    case "search":
      return (
        <>
          <Circle cx="11" cy="11" r="7" {...s} />
          <Line x1="16.2" y1="16.2" x2="21" y2="21" {...s} />
        </>
      );
    case "filter":
      return <Path d="M3.5 5h17l-6.5 7.6V20l-4-2v-5.4z" {...s} />;
    case "menu":
      return (
        <>
          <Line x1="4" y1="7" x2="20" y2="7" {...s} />
          <Line x1="4" y1="12" x2="20" y2="12" {...s} />
          <Line x1="4" y1="17" x2="20" y2="17" {...s} />
        </>
      );
    case "external-link":
      return (
        <>
          <Path d="M14 4h6v6" {...s} />
          <Line x1="20" y1="4" x2="11" y2="13" {...s} />
          <Path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" {...s} />
        </>
      );
    case "copy":
      return (
        <>
          <Rect x="8.5" y="8.5" width="12" height="12" rx="2" {...s} />
          <Path d="M15.5 5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2" {...s} />
        </>
      );
    case "share":
      return (
        <>
          <Circle cx="18" cy="5.5" r="2.5" {...s} />
          <Circle cx="6" cy="12" r="2.5" {...s} />
          <Circle cx="18" cy="18.5" r="2.5" {...s} />
          <Line x1="8.2" y1="10.8" x2="15.8" y2="6.7" {...s} />
          <Line x1="8.2" y1="13.2" x2="15.8" y2="17.3" {...s} />
        </>
      );
    case "download":
      return (
        <>
          <Path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" {...s} />
          <Line x1="12" y1="3" x2="12" y2="15" {...s} />
          <Polyline points="8 11 12 15 16 11" {...s} />
        </>
      );
    case "upload":
      return (
        <>
          <Path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" {...s} />
          <Line x1="12" y1="15" x2="12" y2="3" {...s} />
          <Polyline points="8 7 12 3 16 7" {...s} />
        </>
      );
    case "trash":
      return (
        <>
          <Line x1="4" y1="7" x2="20" y2="7" {...s} />
          <Path d="M9 7V4.5h6V7" {...s} />
          <Path d="M6.5 7l.9 13.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7" {...s} />
          <Line x1="10.5" y1="11" x2="10.5" y2="16.5" {...s} />
          <Line x1="13.5" y1="11" x2="13.5" y2="16.5" {...s} />
        </>
      );
    case "edit":
      return (
        <>
          <Path d="M16.6 3.9a2.2 2.2 0 0 1 3.1 3.1L7.5 19.2 3.5 20.5l1.3-4z" {...s} />
          <Line x1="14.2" y1="6.3" x2="17.7" y2="9.8" {...s} />
        </>
      );
    case "refresh":
      return (
        <>
          <Path d="M20.5 9A9 9 0 0 0 5.6 5.6L4 7.2" {...s} />
          <Polyline points="4 3.5 4 7.5 8 7.5" {...s} />
          <Path d="M3.5 15a9 9 0 0 0 14.9 3.4L20 16.8" {...s} />
          <Polyline points="20 20.5 20 16.5 16 16.5" {...s} />
        </>
      );

    /* ---------- Clinical & health ---------- */
    case "heart-pulse":
      return (
        <>
          <Path d="M12 20.2S4.5 15.7 4.5 10.3A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 3.1c0 5.4-7.5 9.9-7.5 9.9z" {...s} />
          <Polyline points="8 12 10.2 12 11.4 9.6 12.8 14.4 14 12 16 12" {...s} />
        </>
      );
    case "lab":
      return (
        <>
          <Line x1="9" y1="3" x2="15" y2="3" {...s} />
          <Path d="M10 3v5.6L5.3 18a2 2 0 0 0 1.8 3h9.8a2 2 0 0 0 1.8-3L14 8.6V3" {...s} />
          <Line x1="8" y1="15" x2="16" y2="15" {...s} />
        </>
      );
    case "pill":
      return (
        <>
          <Path d="M10.6 3.6a4.9 4.9 0 0 1 6.9 6.9l-7 7a4.9 4.9 0 0 1-6.9-6.9z" {...s} />
          <Line x1="8.6" y1="8.6" x2="15.4" y2="15.4" {...s} />
        </>
      );
    case "stethoscope":
      return (
        <>
          <Path d="M5 3v6a5 5 0 0 0 10 0V3" {...s} />
          <Path d="M10 14v3a5 5 0 0 0 10 0v-2" {...s} />
          <Circle cx="20" cy="12.5" r="1.5" {...s} />
        </>
      );
    case "clipboard":
      return (
        <>
          <Rect x="5" y="4.5" width="14" height="16.5" rx="2" {...s} />
          <Rect x="8.5" y="2.5" width="7" height="4" rx="1.2" {...s} />
          <Line x1="9" y1="11" x2="15" y2="11" {...s} />
          <Line x1="9" y1="15" x2="13" y2="15" {...s} />
        </>
      );
    case "document":
      return (
        <>
          <Path d="M6 3h7.5L18 7.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" {...s} />
          <Polyline points="13.5 3 13.5 7.5 18 7.5" {...s} />
          <Line x1="9" y1="12.5" x2="15" y2="12.5" {...s} />
          <Line x1="9" y1="16.5" x2="13" y2="16.5" {...s} />
        </>
      );
    case "note":
      return (
        <>
          <Rect x="4.5" y="3.5" width="15" height="17" rx="2" {...s} />
          <Line x1="8.5" y1="8.5" x2="15.5" y2="8.5" {...s} />
          <Line x1="8.5" y1="12.5" x2="15.5" y2="12.5" {...s} />
          <Line x1="8.5" y1="16.5" x2="12.5" y2="16.5" {...s} />
        </>
      );
    case "scan":
      return (
        <>
          <Polyline points="4 8.5 4 5.5 7 5.5" {...s} />
          <Polyline points="17 5.5 20 5.5 20 8.5" {...s} />
          <Polyline points="20 15.5 20 18.5 17 18.5" {...s} />
          <Polyline points="7 18.5 4 18.5 4 15.5" {...s} />
          <Line x1="4" y1="12" x2="20" y2="12" {...s} />
        </>
      );
    case "camera":
      return (
        <>
          <Path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" {...s} />
          <Circle cx="12" cy="13" r="3.5" {...s} />
        </>
      );
    case "calendar":
      return (
        <>
          <Rect x="3" y="5" width="18" height="16" rx="2" {...s} />
          <Line x1="8" y1="3" x2="8" y2="7" {...s} />
          <Line x1="16" y1="3" x2="16" y2="7" {...s} />
          <Line x1="3" y1="10" x2="21" y2="10" {...s} />
        </>
      );
    case "clock":
      return (
        <>
          <Circle cx="12" cy="12" r="9" {...s} />
          <Polyline points="12 7 12 12 15.5 14" {...s} />
        </>
      );
    case "building":
      return (
        <>
          <Path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" {...s} />
          <Path d="M15 11h3a2 2 0 0 1 2 2v8" {...s} />
          <Line x1="3" y1="21" x2="21" y2="21" {...s} />
          <Line x1="8" y1="7" x2="11" y2="7" {...s} />
          <Line x1="8" y1="11" x2="11" y2="11" {...s} />
          <Line x1="8" y1="15" x2="11" y2="15" {...s} />
        </>
      );
    case "book":
      return (
        <>
          <Path d="M6 3.5h12a1 1 0 0 1 1 1V20H7a2 2 0 0 1-2-2V4.5a1 1 0 0 1 1-1z" {...s} />
          <Line x1="9" y1="8" x2="16" y2="8" {...s} />
          <Line x1="9" y1="12" x2="16" y2="12" {...s} />
        </>
      );
    case "export":
      return (
        <>
          <Path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" {...s} />
          <Line x1="12" y1="15" x2="12" y2="3" {...s} />
          <Polyline points="8 7 12 3 16 7" {...s} />
        </>
      );
    case "timeline":
      return (
        <>
          <Line x1="3" y1="12" x2="21" y2="12" {...s} />
          <Circle cx="7" cy="12" r="2.2" {...s} />
          <Circle cx="12.5" cy="12" r="2.2" {...s} />
          <Circle cx="18" cy="12" r="2.2" {...s} />
        </>
      );
    case "checklist":
      return (
        <>
          <Polyline points="4 7 5.8 8.8 8.6 5.8" {...s} />
          <Line x1="11.5" y1="7.2" x2="20" y2="7.2" {...s} />
          <Polyline points="4 14.5 5.8 16.3 8.6 13.3" {...s} />
          <Line x1="11.5" y1="14.7" x2="20" y2="14.7" {...s} />
          <Line x1="11.5" y1="19.2" x2="16" y2="19.2" {...s} />
        </>
      );

    /* ---------- AI, trust & security ---------- */
    case "sparkle":
      return (
        <>
          <Path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" {...s} />
          <Path d="M18.5 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" {...s} />
        </>
      );
    case "shield":
      return (
        <>
          <Path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" {...s} />
          <Polyline points="9 12 11.2 14.2 15.5 9.8" {...s} />
        </>
      );
    case "lock":
      return (
        <>
          <Rect x="5" y="10.5" width="14" height="10.5" rx="2" {...s} />
          <Path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" {...s} />
          <Circle cx="12" cy="15.7" r="1.2" {...s} />
        </>
      );
    case "unlock":
      return (
        <>
          <Rect x="5" y="10.5" width="14" height="10.5" rx="2" {...s} />
          <Path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.7-1.4" {...s} />
          <Circle cx="12" cy="15.7" r="1.2" {...s} />
        </>
      );
    case "key":
      return (
        <>
          <Circle cx="7.8" cy="15.8" r="3.8" {...s} />
          <Path d="M10.6 13.2L20 3.8" {...s} />
          <Polyline points="16.8 7 19.3 9.5" {...s} />
        </>
      );
    case "wifi-off":
      return (
        <>
          <Line x1="3" y1="4" x2="21" y2="20" {...s} />
          <Path d="M5.6 10.6a11.6 11.6 0 0 1 4.6-2.7" {...s} />
          <Path d="M18.4 10.6a11.4 11.4 0 0 0-3-2.2" {...s} />
          <Path d="M8.6 14.2a6.5 6.5 0 0 1 5.6-.8" {...s} />
          <Circle cx="12" cy="18.8" r="1" fill={s.stroke} stroke="none" />
        </>
      );
    case "cpu":
      return (
        <>
          <Rect x="6.5" y="6.5" width="11" height="11" rx="2" {...s} />
          <Rect x="10" y="10" width="4" height="4" rx="1" {...s} />
          <Line x1="9.5" y1="3" x2="9.5" y2="6.5" {...s} />
          <Line x1="14.5" y1="3" x2="14.5" y2="6.5" {...s} />
          <Line x1="9.5" y1="17.5" x2="9.5" y2="21" {...s} />
          <Line x1="14.5" y1="17.5" x2="14.5" y2="21" {...s} />
          <Line x1="3" y1="9.5" x2="6.5" y2="9.5" {...s} />
          <Line x1="3" y1="14.5" x2="6.5" y2="14.5" {...s} />
          <Line x1="17.5" y1="9.5" x2="21" y2="9.5" {...s} />
          <Line x1="17.5" y1="14.5" x2="21" y2="14.5" {...s} />
        </>
      );
    case "database":
      return (
        <>
          <Path d="M5 7c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3z" {...s} />
          <Path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7" {...s} />
          <Path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" {...s} />
        </>
      );
    case "warning":
    case "alert-circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9" {...s} />
          <Line x1="12" y1="8" x2="12" y2="12.5" {...s} />
          <Circle cx="12" cy="16" r="0.6" fill={s.stroke} stroke="none" />
        </>
      );
    case "info":
      return (
        <>
          <Circle cx="12" cy="12" r="9" {...s} />
          <Line x1="12" y1="11" x2="12" y2="16.5" {...s} />
          <Circle cx="12" cy="8" r="0.7" fill={s.stroke} stroke="none" />
        </>
      );
    case "check-circle":
      return (
        <>
          <Circle cx="12" cy="12" r="9" {...s} />
          <Polyline points="8 12.2 11 15.2 16 9.6" {...s} />
        </>
      );
    case "eye":
      return (
        <>
          <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" {...s} />
          <Circle cx="12" cy="12" r="3" {...s} />
        </>
      );
    case "globe":
      return (
        <>
          <Circle cx="12" cy="12" r="9" {...s} />
          <Path d="M3.2 12h17.6" {...s} />
          <Path d="M12 3c2.6 2.7 3.9 5.7 3.9 9s-1.3 6.3-3.9 9c-2.6-2.7-3.9-5.7-3.9-9S9.4 5.7 12 3z" {...s} />
        </>
      );
    case "mic":
      return (
        <>
          <Path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z" {...s} />
          <Path d="M5.5 11a6.5 6.5 0 0 0 13 0" {...s} />
          <Line x1="12" y1="17.5" x2="12" y2="21" {...s} />
          <Line x1="8.5" y1="21" x2="15.5" y2="21" {...s} />
        </>
      );
    case "send":
      return (
        <>
          <Path d="M21.5 2.5L2.5 10.6l7.3 2.9 2.9 7.3z" {...s} />
          <Line x1="21.5" y1="2.5" x2="9.8" y2="13.5" {...s} />
        </>
      );
    default:
      return <></>;
  }
}

/**
 * Authentic Apple SF Symbol for every Medora icon name. Names match the
 * official SF Symbols catalog (dot notation); `.fill` variants are reserved
 * for selected tab states in NativeTabs.
 */
export const SF_SYMBOLS: Record<IconName, string> = {
  // Navigation & chrome
  house: "house",
  home: "house",
  chat: "bubble.left.and.bubble.right",
  records: "folder",
  profile: "person.crop.circle",
  patients: "person.2",
  queue: "tray.full",
  workspace: "square.grid.2x2",
  settings: "gearshape",
  "caret-left": "chevron.left",
  "caret-right": "chevron.right",
  "chevron-down": "chevron.down",
  close: "xmark",
  plus: "plus",
  check: "checkmark",
  search: "magnifyingglass",
  filter: "line.3.horizontal.decrease",
  menu: "line.3.horizontal",
  "external-link": "arrow.up.right.square",
  copy: "doc.on.doc",
  share: "square.and.arrow.up",
  download: "arrow.down.circle",
  upload: "arrow.up.circle",
  trash: "trash",
  edit: "pencil",
  refresh: "arrow.clockwise",
  // Clinical & health
  "heart-pulse": "waveform.path.ecg",
  lab: "flask",
  pill: "pills",
  stethoscope: "stethoscope",
  clipboard: "clipboard",
  document: "doc.text",
  scan: "doc.viewfinder",
  camera: "camera",
  calendar: "calendar",
  clock: "clock",
  user: "person",
  users: "person.2",
  building: "building.2",
  book: "book",
  note: "note.text",
  export: "square.and.arrow.up.on.square",
  timeline: "clock.arrow.circlepath",
  checklist: "checklist",
  // AI, trust & security
  sparkle: "sparkles",
  shield: "checkmark.shield",
  lock: "lock",
  unlock: "lock.open",
  key: "key",
  "wifi-off": "wifi.slash",
  cpu: "cpu",
  database: "externaldrive",
  warning: "exclamationmark.triangle",
  info: "info.circle",
  "check-circle": "checkmark.circle",
  "alert-circle": "exclamationmark.circle",
  eye: "eye",
  globe: "globe",
  mic: "mic",
  send: "arrow.up.circle.fill",
};

type SymbolViewComponent = React.ComponentType<{
  name: string;
  size?: number;
  tintColor?: string;
  weight?: "unspecified" | "ultraLight" | "thin" | "light" | "regular" | "medium" | "semibold" | "bold" | "heavy" | "black";
  resizeMode?: "scaleToFill" | "scaleAspectFit" | "scaleAspectFill" | "center" | "redraw";
  fallback?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}>;

/**
 * Resolve expo-symbols' native SymbolView once at module load on iOS only.
 * If the native module is missing (older build, web, Android, Jest) this stays
 * null and the SVG fallback renders untouched — no crash, no broken icons.
 */
function resolveNativeSymbolView(): SymbolViewComponent | null {
  if (Platform.OS !== "ios") return null;
  try {
    if (typeof require !== "function") return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy native lookup: Expo Go / older builds may not include SymbolModule
    const mod = require("expo-symbols") as { SymbolView?: SymbolViewComponent };
    return mod && typeof mod.SymbolView === "function" ? mod.SymbolView : null;
  } catch {
    return null;
  }
}

const NativeSymbolView: SymbolViewComponent | null = resolveNativeSymbolView();

export function Icon({
  name,
  size = 20,
  color = lightTheme.text,
  strokeWidth = 1.75,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const s: StrokeProps = {
    stroke: color,
    strokeWidth,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  };
  const svg = (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Glyph name={name} s={s} />
    </Svg>
  );
  const sfName = SF_SYMBOLS[name];
  if (NativeSymbolView && sfName) {
    return (
      <NativeSymbolView
        name={sfName}
        size={size}
        tintColor={color}
        weight="medium"
        resizeMode="scaleAspectFit"
        fallback={svg}
      />
    );
  }
  return svg;
}

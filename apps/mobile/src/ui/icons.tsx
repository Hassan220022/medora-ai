import React from "react";
import Svg, { Circle, Line, Path, Polyline, Rect } from "react-native-svg";

export type IconName =
  | "house"
  | "chat"
  | "records"
  | "profile"
  | "patients"
  | "settings"
  | "caret-left"
  | "caret-right"
  | "camera"
  | "calendar"
  | "clock"
  | "sparkle"
  | "shield"
  | "warning";

export function Icon({
  name,
  size = 20,
  color = "#161713",
  strokeWidth = 1.75,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "house" ? (
        <>
          <Path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" {...common} />
        </>
      ) : null}
      {name === "chat" ? (
        <>
          <Path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.34-3.86-.94L3.5 21l1.44-4.86A8.5 8.5 0 1 1 21 12z" {...common} />
          <Line x1="8.5" y1="10.5" x2="15.5" y2="10.5" {...common} />
          <Line x1="8.5" y1="14" x2="13" y2="14" {...common} />
        </>
      ) : null}
      {name === "records" ? (
        <>
          <Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" {...common} />
        </>
      ) : null}
      {name === "profile" ? (
        <>
          <Circle cx="12" cy="8.5" r="3.5" {...common} />
          <Path d="M5 19.5a7 7 0 0 1 14 0" {...common} />
        </>
      ) : null}
      {name === "patients" ? (
        <>
          <Circle cx="9.5" cy="8.5" r="3.2" {...common} />
          <Path d="M3.5 19.5a6 6 0 0 1 12 0" {...common} />
          <Circle cx="17" cy="9.5" r="2.3" {...common} />
          <Path d="M17.5 14.5a4.5 4.5 0 0 1 3.5 4.5" {...common} />
        </>
      ) : null}
      {name === "settings" ? (
        <>
          <Circle cx="12" cy="12" r="3" {...common} />
          <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" {...common} />
        </>
      ) : null}
      {name === "caret-left" ? (
        <Polyline points="15 18 9 12 15 6" {...common} />
      ) : null}
      {name === "caret-right" ? (
        <Polyline points="9 18 15 12 9 6" {...common} />
      ) : null}
      {name === "camera" ? (
        <>
          <Path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" {...common} />
          <Circle cx="12" cy="13" r="3.5" {...common} />
        </>
      ) : null}
      {name === "calendar" ? (
        <>
          <Rect x="3" y="5" width="18" height="16" rx="2" {...common} />
          <Line x1="8" y1="3" x2="8" y2="7" {...common} />
          <Line x1="16" y1="3" x2="16" y2="7" {...common} />
          <Line x1="3" y1="10" x2="21" y2="10" {...common} />
        </>
      ) : null}
      {name === "clock" ? (
        <>
          <Circle cx="12" cy="12" r="9" {...common} />
          <Polyline points="12 7 12 12 15.5 14" {...common} />
        </>
      ) : null}
      {name === "sparkle" ? (
        <Path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" {...common} />
      ) : null}
      {name === "shield" ? (
        <>
          <Path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" {...common} />
          <Polyline points="9 12 11.2 14.2 15.5 9.8" {...common} />
        </>
      ) : null}
      {name === "warning" ? (
        <>
          <Circle cx="12" cy="12" r="9" {...common} />
          <Line x1="12" y1="8" x2="12" y2="12.5" {...common} />
          <Circle cx="12" cy="16" r="0.6" fill={color} stroke="none" />
        </>
      ) : null}
    </Svg>
  );
}

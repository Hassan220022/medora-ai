import type { RangeFlag } from "@medora/contracts";

export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${formatDate(iso)}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export function flagLabel(flag: RangeFlag): string {
  switch (flag) {
    case "below": return "Below printed range";
    case "above": return "Above printed range";
    case "within": return "Within printed range";
    default: return "No printed range";
  }
}

export function flagTone(flag: RangeFlag): "success" | "warning" | "danger" | "neutral" {
  if (flag === "within") return "success";
  if (flag === "below" || flag === "above") return "warning";
  return "neutral";
}

export function titleCase(s?: string | null): string {
  if (!s) return "";
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function initials(name?: string | null): string {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

export function engineStateLabel(state?: string | null): string {
  switch (state) {
    case "ready": return "On-device model ready";
    case "absent": return "Model not downloaded";
    case "downloading": return "Downloading model";
    case "verifying": return "Verifying model";
    case "loading": return "Loading model";
    case "running": return "Model running";
    case "unsupported": return "Device not supported for on-device AI";
    case "suspended": return "Model suspended";
    case "error": return "Model error";
    default: return "Checking on-device AI";
  }
}

export function documentKindLabel(kind?: string | null): string {
  switch (kind) {
    case "lab_report": return "Lab report";
    case "medical_letter": return "Medical letter";
    case "prescription": return "Prescription";
    case "imaging_report": return "Imaging report";
    default: return "Document";
  }
}

export function extractionStateLabel(state?: string | null): string {
  switch (state) {
    case "pending": return "Awaiting extraction";
    case "extracted": return "Values need your confirmation";
    case "confirmed": return "Values confirmed";
    case "failed": return "Extraction failed";
    default: return titleCase(state);
  }
}

export function referenceRangeText(low?: number, high?: number, unit?: string): string {
  if (low === undefined && high === undefined) return "No printed reference range";
  const u = unit ? ` ${unit}` : "";
  if (low !== undefined && high !== undefined) return `Printed range ${low}–${high}${u}`;
  if (low !== undefined) return `Printed range above ${low}${u}`;
  return `Printed range below ${high}${u}`;
}

export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  const msg = (err as any)?.message;
  return typeof msg === "string" && msg ? msg : fallback;
}

export function isOfflineError(err: unknown): boolean {
  return (err as any)?.code === "offline" || /offline|network/i.test(errorMessage(err, ""));
}

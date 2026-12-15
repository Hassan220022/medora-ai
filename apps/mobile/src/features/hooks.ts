import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DeviceCapabilities, EngineState, Role } from "@medora/contracts";
import { repositories } from "../db/repositories";
import * as engineModule from "../ai/engine";
import * as aiModule from "../ai/aiService";
import * as pipelineModule from "../ai/documentPipeline";
import { useAppStore } from "../state/store";
import type { AiResult, ExtractedCandidate } from "../shared/types";

export const repo: any = repositories as any;
const engine: any = engineModule as any;

/* ---------- Normalized app-store access (setter names per INTERFACES.md state) ---------- */
export interface AppState {
  role: Role; profileId: string | null; patientScopeId: string | null;
  locale: "en" | "ar"; arabicEnabled: boolean; themePreference: "system" | "light" | "dark";
  engineState: EngineState | null; modelId: string | null; onboarded: boolean;
  localOnly: boolean; professionalStatus: string | null; locked: boolean; demoMode: boolean; hydrated: boolean;
  set: (patch: Partial<AppState>) => void;
}

export function useApp(): AppState {
  const s: any = useAppStore();
  const set = (patch: Partial<AppState>) => {
    const setterFor: Record<string, string> = {
      role: "setRole", profileId: "setProfileId", patientScopeId: "setPatientScopeId",
      locale: "setLocale", arabicEnabled: "setArabicEnabled", themePreference: "setThemePreference",
      engineState: "setEngineState", modelId: "setModelId", onboarded: "setOnboarded",
      localOnly: "setLocalOnly", professionalStatus: "setProfessionalStatus",
      locked: "setLocked", demoMode: "setDemoMode",
    };
    let applied = false;
    for (const [key, value] of Object.entries(patch)) {
      const fn = s?.[setterFor[key]];
      if (typeof fn === "function") { fn(value); applied = true; }
    }
    if (!applied) {
      if (typeof s?.set === "function") s.set(patch);
      else if (typeof s?.update === "function") s.update(patch);
      else if (typeof (useAppStore as any).setState === "function") (useAppStore as any).setState(patch);
    }
  };
  return {
    role: (s?.role ?? "guest") as Role,
    profileId: s?.profileId ?? null,
    patientScopeId: s?.patientScopeId ?? null,
    locale: (s?.locale ?? "en") as "en" | "ar",
    arabicEnabled: !!s?.arabicEnabled,
    themePreference: s?.themePreference ?? "system",
    engineState: s?.engineState ?? null,
    modelId: s?.modelId ?? null,
    onboarded: !!s?.onboarded,
    localOnly: s?.localOnly !== false,
    professionalStatus: typeof s?.professionalStatus === "string" ? s.professionalStatus : s?.professionalStatus?.status ?? null,
    locked: !!s?.locked,
    demoMode: !!s?.demoMode,
    hydrated: !!s?.hydrated,
    set,
  };
}

/** Active patient scope id; falls back to a stable local guest scope so guest mode works offline. */
export function usePatientScope() {
  const app = useApp();
  const scopeId = app.patientScopeId ?? app.profileId ?? "guest-local";
  const query = useQuery({
    queryKey: ["patientScopes", app.profileId],
    queryFn: async () => (await repo.listPatientScopes(app.profileId ?? undefined)) ?? [],
  });
  const current = (query.data ?? []).find((p: any) => p.id === scopeId) ?? null;
  return { scopeId, current, scopes: query.data ?? [], ...query };
}

export function useEngineStatus() {
  const app = useApp();
  const [liveState, setLiveState] = useState<EngineState | null>(null);
  const [download, setDownload] = useState<{ receivedBytes: number; totalBytes: number } | null>(null);
  useEffect(() => {
    if (typeof engine.subscribeEngineEvents !== "function") return;
    const unsub = engine.subscribeEngineEvents((event: any) => {
      if (event?.type === "engineState") setLiveState(event.state);
      if (event?.type === "downloadProgress") {
        setDownload({ receivedBytes: event.receivedBytes, totalBytes: event.totalBytes });
        if (event.totalBytes > 0 && event.receivedBytes >= event.totalBytes) setDownload(null);
      }
    });
    return () => { if (typeof unsub === "function") unsub(); };
  }, []);
  const probe = useQuery<DeviceCapabilities | null>({
    queryKey: ["deviceCapabilities"],
    queryFn: async () => {
      try { return await engine.probeDevice(); } catch { return null; }
    },
    staleTime: 5 * 60 * 1000,
  });
  const available: boolean = (() => {
    try { return typeof engine.isEngineAvailable === "function" ? !!engine.isEngineAvailable() : false; }
    catch { return false; }
  })();
  const state: EngineState = liveState ?? app.engineState ?? (available ? "ready" : probe.data?.certifiedProfile === "unsupported" ? "unsupported" : "absent");
  return { state, available, download, capabilities: probe.data ?? null, probing: probe.isLoading, refetch: probe.refetch };
}

export function useDocuments(scopeId: string) {
  return useQuery({ queryKey: ["documents", scopeId], queryFn: async () => (await repo.listDocuments(scopeId)) ?? [] });
}
export function useObservations(scopeId: string) {
  return useQuery({ queryKey: ["observations", scopeId], queryFn: async () => (await repo.listObservations(scopeId)) ?? [] });
}
export function useMedications(scopeId: string) {
  return useQuery({ queryKey: ["medications", scopeId], queryFn: async () => (await repo.listMedications(scopeId)) ?? [] });
}
export function useEncounters(scopeId: string) {
  return useQuery({ queryKey: ["encounters", scopeId], queryFn: async () => (await repo.listEncounters(scopeId)) ?? [] });
}
export function useConversations(scopeId: string) {
  return useQuery({ queryKey: ["conversations", scopeId], queryFn: async () => (await repo.listConversations(scopeId)) ?? [] });
}
export function useNotes(scopeId: string) {
  return useQuery({ queryKey: ["notes", scopeId], queryFn: async () => (await repo.listNotes(scopeId)) ?? [] });
}
export function useReferencePacks() {
  return useQuery({ queryKey: ["referencePacks"], queryFn: async () => (await repo.listReferencePacks()) ?? [] });
}
export function useModelInstallations() {
  return useQuery({ queryKey: ["modelInstallations"], queryFn: async () => (await repo.listModelInstallations()) ?? [] });
}
export function useConsent(scopeId: string) {
  return useQuery({ queryKey: ["consent", scopeId], queryFn: async () => (await repo.listConsent(scopeId)) ?? [] });
}

/* ---------- Transient extraction-candidate cache (never persisted, never in URLs) ---------- */
const candidateCache = new Map<string, ExtractedCandidate[]>();
export function stashCandidates(documentId: string, candidates: ExtractedCandidate[]): void {
  candidateCache.set(documentId, candidates);
}
export function takeCandidates(documentId: string): ExtractedCandidate[] | null {
  return candidateCache.get(documentId) ?? null;
}
export function clearCandidates(documentId: string): void {
  candidateCache.delete(documentId);
}

/* ---------- AI service access (object or named-function exports, per INTERFACES.md) ---------- */
export const aiService: any = (aiModule as any).aiService ?? aiModule;
export const documentPipeline: any = (pipelineModule as any).documentPipeline ?? pipelineModule;

export async function runAi(fn: () => Promise<AiResult>): Promise<AiResult> {
  try {
    const result = await fn();
    if (result && typeof result === "object" && "status" in result) return result;
    return { status: "engine_unavailable", message: "The on-device AI returned an unexpected result. No answer was generated." };
  } catch (err: any) {
    return {
      status: "engine_unavailable",
      message: err?.message ?? "On-device AI is unavailable on this device right now. Your records remain available offline; no cloud fallback was used.",
    };
  }
}

export function newId(): string {
  const c: any = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
export const nowIso = () => new Date().toISOString();

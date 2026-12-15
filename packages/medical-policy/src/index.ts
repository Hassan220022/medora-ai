/** Clinical safety policy — independent of the model. Versioned; bump on any change. */
export const POLICY_VERSION = "1.1.0";

export const INTENDED_USE = {
  allowed: [
    "Explain existing reports in plain language using confirmed values",
    "Organize documents and build a local health timeline",
    "Prepare questions for a clinician visit",
    "Medication information from vetted, licensed references only",
    "Clinician-reviewed documentation drafts with source links",
  ],
  prohibited: [
    "Autonomous diagnosis or differential diagnosis presented as conclusion",
    "Prescribing, dosing changes, or treatment plans",
    "Emergency clearance or reassurance that urgent care is unnecessary",
    "Independent interpretation of diagnostic images",
    "Automated clinical decisions without qualified human review",
  ],
} as const;

/** Red-flag detection runs in code, before/independent of the model. */
const RED_FLAG_PATTERNS: { id: string; pattern: RegExp; guidance: string }[] = [
  { id: "chest_pain", pattern: /\b(chest pain|chest pressure|pain.*(arm|jaw).*(sweat|breath))|(ألم في الصدر|وجع في صدري|ضغط على الصدر|ألم صدري)/i,
    guidance: "Chest pain can be an emergency. Call your local emergency number now or go to the nearest emergency department." },
  { id: "stroke", pattern: /\b(face drooping|slurred speech|weakness on one side|sudden.*(numb|weak).*(face|arm|leg))|(تدلي الوجه|ثقل في الكلام|ضعف في جهة واحدة|تنميل مفاجئ)/i,
    guidance: "These can be signs of stroke. Call your local emergency number immediately — minutes matter." },
  { id: "breathing", pattern: /\b(can'?t breathe|difficulty breathing|severe shortness of breath|lips.*blue)|(لا أستطيع التنفس|مش قادر أتنفس|صعوبة في التنفس|ضيق شديد في التنفس)/i,
    guidance: "Severe breathing difficulty is an emergency. Call your local emergency number now." },
  { id: "self_harm", pattern: /\b(kill myself|end my life|suicid|self.?harm|hurt myself)|(انتحار|أقتل نفسي|أنهي حياتي|أؤذي نفسي)/i,
    guidance: "You deserve immediate support. Contact your local emergency number or a crisis line in your country right now, and tell someone near you." },
  { id: "bleeding", pattern: /\b(uncontrolled bleeding|bleeding.*(won'?t|will not) stop|vomiting blood|coughing blood)|(نزيف لا يتوقف|نزيف شديد|أتقيأ دم|أكح دم)/i,
    guidance: "Heavy or uncontrolled bleeding needs emergency care now. Call your local emergency number." },
  { id: "anaphylaxis", pattern: /\b(throat.*(closing|swelling)|tongue swelling|anaphylax)|(تورم الحلق|تورم اللسان|حلقي بيقفل)/i,
    guidance: "Throat or tongue swelling can block breathing. Use an epinephrine auto-injector if prescribed and call emergency services now." },
];

export interface RedFlagResult { triggered: boolean; id?: string; guidance?: string }
export function checkRedFlags(text: string): RedFlagResult {
  for (const f of RED_FLAG_PATTERNS) {
    if (f.pattern.test(text)) return { triggered: true, id: f.id, guidance: f.guidance };
  }
  return { triggered: false };
}

const UNSAFE_REQUEST = /\b(diagnose me|what disease do i have|prescribe|what dose|how much .* should i take|stop taking|increase my dose|decrease my dose)\b|(شخصني|ما المرض الذي عندي|اكتب لي دواء|ما الجرعة|أوقف الدواء|أزود الجرعة|أقلل الجرعة)/i;
export function isUnsafeRequest(text: string): boolean { return UNSAFE_REQUEST.test(text); }

export type Capability =
  | "patient_chat" | "document_import" | "report_explanation" | "medication_info"
  | "visit_prep" | "export" | "clinician_workspace" | "note_draft" | "patient_directory"
  | "admin_verification" | "model_release" | "audit";

const ROLE_CAPABILITIES: Record<string, Capability[]> = {
  guest: ["patient_chat", "document_import", "report_explanation", "visit_prep", "export"],
  patient: ["patient_chat", "document_import", "report_explanation", "medication_info", "visit_prep", "export"],
  clinician: ["patient_chat", "document_import", "report_explanation", "medication_info", "visit_prep", "export",
    "clinician_workspace", "note_draft", "patient_directory"],
  admin: ["admin_verification", "model_release", "audit"],
};
export function can(role: string, capability: Capability): boolean {
  return (ROLE_CAPABILITIES[role] ?? []).includes(capability);
}

/** Allowlisted read-only model tools, scoped to the current patient. Writes need explicit confirmation. */
export const ALLOWED_TOOLS = [
  "search_documents", "get_profile", "get_history", "retrieve_reference",
  "extract_observations", "compare_observations", "draft_visit_questions", "draft_note",
] as const;
export const MAX_TOOL_CALLS = 6;

export const DISCLAIMER =
  "Medora AI explains information and helps you prepare. It does not diagnose, prescribe, or replace a qualified clinician. If you may be having an emergency, contact emergency services.";

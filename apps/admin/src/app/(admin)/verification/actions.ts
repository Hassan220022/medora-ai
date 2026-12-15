"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdminAction } from "@/lib/auth/session";
import { DecisionInputSchema } from "@/lib/types";
import { validateDecision } from "@/lib/verification-state";

/** Date-only form values (YYYY-MM-DD) mean "valid through end of that day, UTC". */
function normalizeExpiresAt(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.000Z` : value;
}

function detailUrl(id: string, key: "notice" | "error", value: string): string {
  // Messages are generic admin-facing strings only — never PHI, never the reason text.
  return `/verification/${encodeURIComponent(id)}?${key}=${encodeURIComponent(value.slice(0, 300))}`;
}

/**
 * Record a verification decision. Bound with the request id from the detail
 * page: `decideVerificationAction.bind(null, id)`.
 * Authorization and the state machine are re-checked here server-side, and
 * the backend must enforce both again. Outcomes redirect back to the detail
 * page with a notice code or an encoded error message.
 */
export async function decideVerificationAction(id: string, formData: FormData): Promise<void> {
  const session = await requireAdminAction("admin_verification");

  const expiresAtRaw = formData.get("expiresAt");
  const parsed = DecisionInputSchema.safeParse({
    action: formData.get("action"),
    reason: formData.get("reason"),
    expiresAt:
      typeof expiresAtRaw === "string" && expiresAtRaw.trim() !== ""
        ? normalizeExpiresAt(expiresAtRaw.trim())
        : undefined,
  });
  if (!parsed.success) {
    redirect(detailUrl(id, "error", parsed.error.issues[0]?.message ?? "Invalid decision input."));
  }
  const input = parsed.data;

  let error: string | null = null;
  try {
    const current = await adminApi.getVerification(id, session.accessToken);
    if (!current.data) {
      error = "Verification request not found.";
    } else {
      error = validateDecision(current.data.status, input);
      if (!error) {
        await adminApi.decideVerification(
          id,
          { action: input.action, reason: input.reason, expiresAt: input.expiresAt },
          session.accessToken,
        );
      }
    }
  } catch (e) {
    error =
      e instanceof ApiError
        ? e.message
        : "The decision could not be recorded. Please retry.";
  }

  if (error) redirect(detailUrl(id, "error", error));

  revalidatePath("/verification");
  revalidatePath(`/verification/${id}`);
  revalidatePath("/");
  redirect(detailUrl(id, "notice", input.action));
}

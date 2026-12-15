"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdminAction } from "@/lib/auth/session";
import { DeletionActionInputSchema } from "@/lib/types";
import { DELETION_ALLOWED } from "@/lib/deletion-state";



function listUrl(key: "notice" | "error", value: string): string {
  // Generic admin-facing strings only — never PHI, never the note text.
  return `/deletion-requests?${key}=${encodeURIComponent(value.slice(0, 300))}`;
}

/**
 * Act on a deletion request. Bound with the request id from the list page:
 * `actOnDeletionAction.bind(null, id)`. Current status is re-fetched and the
 * transition re-validated server-side before calling the API.
 */
export async function actOnDeletionAction(id: string, formData: FormData): Promise<void> {
  const session = await requireAdminAction("admin_verification");

  const parsed = DeletionActionInputSchema.safeParse({
    action: formData.get("action"),
    note: formData.get("note"),
  });
  if (!parsed.success) {
    redirect(listUrl("error", parsed.error.issues[0]?.message ?? "Invalid deletion action input."));
  }
  const input = parsed.data;

  let error: string | null = null;
  try {
    const { data: current } = await adminApi.getDeletion(id, session.accessToken);
    if (!current) {
      error = "Deletion request not found.";
    } else if (!DELETION_ALLOWED[current.status].includes(input.action)) {
      error =
        DELETION_ALLOWED[current.status].length === 0
          ? `Deletion request is "${current.status}" and cannot be changed.`
          : `Cannot ${input.action} a deletion request with status "${current.status}". Allowed actions: ${DELETION_ALLOWED[current.status].join(", ")}.`;
    } else {
      await adminApi.actOnDeletion(id, { action: input.action, note: input.note }, session.accessToken);
    }
  } catch (e) {
    error =
      e instanceof ApiError ? e.message : "The deletion action could not be recorded. Please retry.";
  }

  if (error) redirect(listUrl("error", error));

  revalidatePath("/deletion-requests");
  revalidatePath("/");
  redirect(listUrl("notice", input.action));
}

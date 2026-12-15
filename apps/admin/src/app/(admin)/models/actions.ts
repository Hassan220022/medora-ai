"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdminAction } from "@/lib/auth/session";
import { validateRevoke, validateRollout } from "@/lib/model-release";
import { RevokeInputSchema, RolloutInputSchema, type ModelRelease } from "@/lib/types";

/**
 * Model-release mutations. Both actions re-check the capability, parse with
 * Zod, re-fetch the current release, and re-validate the transition with the
 * pure helpers before calling the API — the disabled forms in the UI are a
 * convenience, never the enforcement. Outcomes redirect back to the detail
 * page with ?notice= / ?error= so the result survives a refresh.
 */

const detailPath = (id: string) => `/models/${encodeURIComponent(id)}`;

function fail(id: string, message: string): never {
  redirect(`${detailPath(id)}?error=${encodeURIComponent(message)}`);
}

function failList(message: string): never {
  redirect(`/models?error=${encodeURIComponent(message)}`);
}

/** Run an API call, converting ApiError to a message instead of throwing. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await fn() };
  } catch (e) {
    if (e instanceof ApiError)
      return { error: e.requestId ? `${e.message} (request ${e.requestId})` : e.message };
    throw e;
  }
}

async function currentRelease(id: string, token?: string): Promise<ModelRelease> {
  const result = await attempt(() => adminApi.getModel(id, token));
  if ("error" in result) fail(id, result.error);
  const { data } = result.value;
  if (!data) failList("That model release no longer exists.");
  return data;
}

function revalidate(id: string) {
  revalidatePath("/models");
  revalidatePath(detailPath(id));
}

export async function updateRolloutAction(id: string, formData: FormData): Promise<void> {
  const session = await requireAdminAction("model_release");
  const parsed = RolloutInputSchema.safeParse({
    rolloutPercent: formData.get("rolloutPercent"),
    reason: formData.get("reason"),
  });
  if (!parsed.success)
    fail(id, parsed.error.issues[0]?.message ?? "Invalid rollout input.");

  const current = await currentRelease(id, session.accessToken);
  const validation = validateRollout(current, parsed.data);
  if (!validation.ok) fail(id, validation.error);

  const result = await attempt(() =>
    adminApi.updateRollout(id, parsed.data, session.accessToken),
  );
  if ("error" in result) fail(id, result.error);

  revalidate(id);
  redirect(
    `${detailPath(id)}?notice=${encodeURIComponent(
      `Rollout updated to ${result.value.data.rolloutPercent}% for revision ${result.value.data.revision}.`,
    )}`,
  );
}

export async function revokeModelAction(id: string, formData: FormData): Promise<void> {
  const session = await requireAdminAction("model_release");
  const parsed = RevokeInputSchema.safeParse({
    reason: formData.get("reason"),
    confirmRevision: formData.get("confirmRevision"),
  });
  if (!parsed.success)
    fail(id, parsed.error.issues[0]?.message ?? "Invalid revocation input.");

  const current = await currentRelease(id, session.accessToken);
  const validation = validateRevoke(current, parsed.data);
  if (!validation.ok) fail(id, validation.error);

  const result = await attempt(() =>
    adminApi.revokeModel(id, { reason: parsed.data.reason }, session.accessToken),
  );
  if ("error" in result) fail(id, result.error);

  revalidate(id);
  redirect(
    `${detailPath(id)}?notice=${encodeURIComponent(
      `Revision ${result.value.data.revision} revoked. Devices enforce this when they next reconnect.`,
    )}`,
  );
}

import type { DeletionRequest } from "./types";
export type DeletionAction = "start" | "complete" | "reject" | "legal_hold";
export type DeletionStatus = DeletionRequest["status"];
/** Allowed deletion transitions. Backend must enforce independently.
 *  legal_hold -> start only (release hold); completed/rejected terminal. */
export const DELETION_ALLOWED: Readonly<Record<DeletionStatus, readonly DeletionAction[]>> = {
  pending: ["start", "reject", "legal_hold"],
  in_progress: ["complete", "reject", "legal_hold"],
  legal_hold: ["start"],
  completed: [],
  rejected: [],
};
export const canDeletionTransition = (s: DeletionStatus, a: DeletionAction) =>
  DELETION_ALLOWED[s].includes(a);

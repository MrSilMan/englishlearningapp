import type { StudentStatus } from "@/generated/prisma/enums";

/** What the manager sees. "PAST_DUE" is an active student with an overdue subscription. */
export const STUDENT_STATES = ["ACTIVE", "PAST_DUE", "PENDING", "INACTIVE", "ANONYMISED"] as const;
export type StudentState = (typeof STUDENT_STATES)[number];

export function studentState(status: StudentStatus, isOverdue: boolean): StudentState {
  return status === "ACTIVE" && isOverdue ? "PAST_DUE" : status;
}

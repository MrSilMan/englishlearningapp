"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult, FormState } from "@/lib/form-state";
import { idSchema, text, toFormState } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import {
  createGroup,
  groupSchema,
  moveStudents,
  setGroupArchived,
  updateGroup,
  type MoveResult,
} from "@/server/services/groups";

/** Each lesson row sends one weekday, one start and one end, in the same order. */
function readSchedule(formData: FormData) {
  const starts = formData.getAll("schedule.start");
  const ends = formData.getAll("schedule.end");
  return formData
    .getAll("schedule.weekday")
    .map((weekday, index) => ({ weekday, start: starts[index], end: ends[index] }));
}

/** Creates a group when `id` is null. */
export async function saveGroupAction(id: string | null, _previous: FormState, formData: FormData): Promise<FormState> {
  const result = await managerAction("group.save", async ({ db, managerId }) => {
    const parsed = groupSchema.safeParse({
      name: text(formData, "name"),
      description: text(formData, "description"),
      level: text(formData, "level"),
      teacherName: text(formData, "teacherName"),
      timeZone: text(formData, "timeZone"),
      schedule: readSchedule(formData),
      capacity: text(formData, "capacity"),
      whatsappInviteUrl: text(formData, "whatsappInviteUrl"),
    });
    if (!parsed.success) return toFormState(parsed.error);
    if (id === null) return createGroup(db, managerId, parsed.data);
    const groupId = idSchema.parse(id);
    const updated = await updateGroup(db, managerId, groupId, parsed.data);
    return updated ? { id: groupId } : { error: "notFound" as const };
  });
  if (!("id" in result)) return result;
  refresh();
  redirect(`/grupos/${result.id}`);
}

export async function setGroupArchivedAction(id: string, archived: boolean): Promise<ActionResult> {
  return managerAction("group.archive", async ({ db, managerId }) => {
    const result = await setGroupArchived(db, managerId, idSchema.parse(id), archived === true);
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}

export type MoveState = ActionResult & { result?: MoveResult };

export async function moveStudentsAction(_previous: MoveState, formData: FormData): Promise<MoveState> {
  return managerAction("group.moveStudents", async ({ db, managerId }) => {
    const result = await moveStudents(db, managerId, {
      sourceGroupId: idSchema.parse(formData.get("sourceGroupId")),
      targetGroupId: idSchema.parse(formData.get("targetGroupId")),
      studentIds: idSchema.array().min(1).max(1000).parse(formData.getAll("studentIds")),
    });
    refresh();
    return { result };
  });
}

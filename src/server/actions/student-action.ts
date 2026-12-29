import "server-only";
import type { ActionError } from "@/lib/form-state";
import { requireStudent } from "@/server/auth/student-session";
import { getDb, type Db } from "@/server/db/client";
import { runAction } from "./run-action";

type Student = Awaited<ReturnType<typeof requireStudent>>;

/** Every action on the student's page goes through here, so it only ever reaches that student's data. */
export async function studentAction<T extends object>(
  name: string,
  run: (context: { db: Db; student: Student }) => Promise<T>,
): Promise<T | { error: ActionError }> {
  const student = await requireStudent();
  return runAction(name, () => run({ db: getDb(), student }));
}

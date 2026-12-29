import "server-only";
import type { ActionError } from "@/lib/form-state";
import { requireManager } from "@/server/auth/session";
import { getDb, type Db } from "@/server/db/client";
import { runAction } from "./run-action";

/** Every manager server action goes through here, so the login is always checked first. */
export async function managerAction<T extends object>(
  name: string,
  run: (context: { db: Db; managerId: string; timeZone: string }) => Promise<T>,
): Promise<T | { error: ActionError }> {
  const manager = await requireManager();
  return runAction(name, () => run({ db: getDb(), managerId: manager.id, timeZone: manager.timeZone }));
}

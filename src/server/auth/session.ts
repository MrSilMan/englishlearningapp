import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth, MANAGER_ROLE } from "./auth";

/** The signed-in manager, or null. Checked against the database once per request. */
export const getManager = cache(async () => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  return session?.user.role === MANAGER_ROLE ? session.user : null;
});

/** Call this in every manager page and server action. A layout check alone is not enough. */
export async function requireManager() {
  const manager = await getManager();
  if (!manager) redirect("/entrar");
  return manager;
}

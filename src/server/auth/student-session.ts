import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getEnv } from "@/config/env";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { closeSession, findSessionStudent, openSession } from "@/server/services/student-access";

const SESSION_COOKIE = "student-session";

/** The cookie is sent only to the student's pages, and page scripts cannot read it. */
const cookieOptions = () => ({
  path: "/conta",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: getEnv().APP_URL.startsWith("https:"),
});

const readSession = async () => readToken((await cookies()).get(SESSION_COOKIE)?.value);

/** The student who is signed in, or null. Checked once per request. */
export const getStudent = cache(async () => {
  const tokenHash = await readSession();
  return tokenHash ? findSessionStudent(getDb(), tokenHash) : null;
});

/** Every page and action with a student's data starts here. */
export async function requireStudent() {
  return (await getStudent()) ?? redirect("/conta");
}

/** Uses up the link from the email. Returns the student's language, or null when the link no longer works. */
export async function signInStudent(accessToken: string): Promise<{ locale: string } | null> {
  const tokenHash = readToken(accessToken);
  const session = tokenHash && (await openSession(getDb(), tokenHash));
  if (!session) return null;
  (await cookies()).set(SESSION_COOKIE, session.token, { ...cookieOptions(), expires: session.expiresAt });
  return { locale: session.locale };
}

export async function signOutStudent(): Promise<void> {
  const tokenHash = await readSession();
  if (tokenHash) await closeSession(getDb(), tokenHash);
  (await cookies()).set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}

"use server";

import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getEnv } from "@/config/env";
import { getAuth } from "@/server/auth/auth";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { loginManager } from "@/server/services/manager-login";

export type LoginState = {
  /** Sent back so the field is not cleared after an error. */
  email: string;
  error?: { key: "invalid" | "unavailable" } | { key: "rateLimited"; minutes: number };
};

const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

export async function loginAction(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const requestHeaders = await headers();
  const email = String(formData.get("email") ?? "").slice(0, 254);
  const parsed = loginSchema.safeParse({ email: email.trim(), password: formData.get("password") });
  if (!parsed.success) return { email, error: { key: "invalid" } };

  const state = await runWithRequestId(
    requestHeaders.get("x-request-id"),
    async (): Promise<LoginState | null> => {
      try {
        const result = await loginManager({
          ...parsed.data,
          ip: getClientIp(requestHeaders, getEnv().TRUSTED_PROXY_HOPS),
          headers: new Headers(requestHeaders),
        });
        if (result.ok) return null;
        return result.reason === "rateLimited"
          ? { email, error: { key: "rateLimited", minutes: Math.ceil(result.retryAfterSeconds / 60) } }
          : { email, error: { key: "invalid" } };
      } catch (error) {
        logger.error("Manager login unavailable", { error });
        Sentry.captureException(error);
        return { email, error: { key: "unavailable" } };
      }
    },
  );
  if (state) return state;
  redirect("/painel");
}

export async function logoutAction() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/entrar");
}

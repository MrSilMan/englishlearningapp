import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { getEnv } from "@/config/env";
import { getDb } from "@/server/db/client";
import { logger } from "@/server/logging/logger";

export const MANAGER_ROLE = "manager";
export const MIN_PASSWORD_LENGTH = 12;

function createAuth() {
  const env = getEnv();
  return betterAuth({
    appName: "NewFluent",
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: prismaAdapter(getDb(), { provider: "postgresql", transaction: true }),
    emailAndPassword: {
      enabled: true,
      // Managers are created only by the seed script.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    user: {
      additionalFields: {
        role: { type: "string", required: true, input: false },
        timeZone: { type: "string", required: true, input: false },
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    telemetry: { enabled: false },
    logger: {
      log: (level, message, ...details) => logger[level](`Auth: ${message}`, details.length > 0 ? { details } : {}),
    },
    // Must stay last: it copies cookies set by server actions to the response.
    plugins: [nextCookies()],
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

/**
 * There is no public /api/auth route: the login and logout server actions call this directly.
 * Better Auth does not rate limit such calls, so the login service does.
 */
export function getAuth() {
  instance ??= createAuth();
  return instance;
}

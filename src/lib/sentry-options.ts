import type { init } from "@sentry/nextjs";
import { redact } from "./redact";

type SentryOptions = NonNullable<Parameters<typeof init>[0]>;

/** Redacts everything except the SDK's own metadata, which it removes before sending. */
function redactEvent<T extends object>(event: T): T {
  const { sdkProcessingMetadata, ...data } = event as T & { sdkProcessingMetadata?: unknown };
  return { ...(redact(data) as T), sdkProcessingMetadata };
}

/**
 * Options shared by the browser, server, edge and worker.
 * Sentry collects request and user data by default, so each source is turned off here.
 * What remains still passes through `redact` before it leaves the process.
 */
export const sharedSentryOptions = {
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
  },
  beforeSend: redactEvent,
  beforeBreadcrumb: <T extends object>(breadcrumb: T): T => redact(breadcrumb) as T,
} satisfies SentryOptions;

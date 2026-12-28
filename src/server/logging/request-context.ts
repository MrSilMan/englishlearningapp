import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type RequestContext = { requestId: string };

const storage = new AsyncLocalStorage<RequestContext>();
const SAFE_ID = /^[\w-]{8,64}$/;

export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** Runs `fn` so that every log inside it carries the same request ID. */
export function runWithRequestId<T>(incomingId: string | null | undefined, fn: (requestId: string) => T): T {
  // Reject odd values: this header comes from the client and ends up in logs.
  const requestId = incomingId && SAFE_ID.test(incomingId) ? incomingId : randomUUID();
  return storage.run({ requestId }, () => fn(requestId));
}

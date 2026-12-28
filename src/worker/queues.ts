export const SYSTEM_QUEUE = "system";
export const HEARTBEAT_JOB = "heartbeat";

/** Written by the heartbeat job and read by the container health check. */
export const HEARTBEAT_KEY = "worker:heartbeat";
export const HEARTBEAT_EVERY_MS = 30_000;
export const HEARTBEAT_TTL_SECONDS = 90;

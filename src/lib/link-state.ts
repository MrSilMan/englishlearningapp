import type { LinkStatus } from "@/generated/prisma/enums";

/** The status now. A link stops working at `expiresAt`, even before a job marks it as expired. */
export function linkState(link: { status: LinkStatus; expiresAt: Date }, now = new Date()): LinkStatus {
  const isOpen = link.status === "PENDING" || link.status === "OPENED";
  return isOpen && link.expiresAt <= now ? "EXPIRED" : link.status;
}

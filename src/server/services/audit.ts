import type { Prisma } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";

type AuditEntry = {
  /** Null when the system or a student did it. */
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  /** IDs and settings only: never personal data or tokens. */
  metadata?: Prisma.InputJsonObject;
};

export async function recordAudit(db: DbOrTx, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({ data: entry });
}

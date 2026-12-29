import { webhookHandler } from "@/server/actions/webhook-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = webhookHandler("STRIPE");

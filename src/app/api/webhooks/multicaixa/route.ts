import { webhookHandler } from "@/server/actions/webhook-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Answers 503 until a Multicaixa Express provider is set up. */
export const POST = webhookHandler("MULTICAIXA_EXPRESS");

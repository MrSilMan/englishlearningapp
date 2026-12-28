import { runWithRequestId } from "@/server/logging/request-context";
import { checkHealth } from "@/server/services/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return runWithRequestId(request.headers.get("x-request-id"), async (requestId) => {
    const report = await checkHealth();
    return Response.json(report, {
      status: report.status === "ok" ? 200 : 503,
      headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
    });
  });
}

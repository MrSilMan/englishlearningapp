import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { runWithRequestId } from "@/server/logging/request-context";
import { exportStudent } from "@/server/services/student-privacy";

/** Downloads everything stored about one student as a JSON file. */
export async function GET(request: Request, { params }: RouteContext<"/alunos/[id]/exportar">) {
  const manager = await requireManager();
  const { id } = await params;
  return runWithRequestId(request.headers.get("x-request-id"), async () => {
    const data = await exportStudent(getDb(), manager.id, id);
    if (!data) return new Response(null, { status: 404 });
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        // The ID instead of the name, because file names end up in download lists and backups.
        "content-disposition": `attachment; filename="aluno-${id.replace(/[^\w-]/g, "")}.json"`,
        "cache-control": "no-store",
      },
    });
  });
}

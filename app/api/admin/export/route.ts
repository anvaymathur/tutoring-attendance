import { exportCsv } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";
import { today } from "@/lib/config";

export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response("Not signed in.", { status: 401 });
  const role = new URL(request.url).searchParams.get("role") === "student" ? "student" : "tutor";
  const csv = await exportCsv(role);
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${role}s-attendance-${today()}.csv"`,
    },
  });
}

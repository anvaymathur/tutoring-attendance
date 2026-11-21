import { editAttendance } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

/** Change one attendance cell from the dashboard's Attendance sheet tab. */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  if ((b.role !== "tutor" && b.role !== "student") || !Number.isInteger(b.row) || typeof b.name !== "string")
    return Response.json({ ok: false, message: "Bad request." }, { status: 400 });
  try {
    const result = await editAttendance({
      role: b.role,
      row: b.row,
      name: b.name,
      session: String(b.session ?? ""),
      value: String(b.value ?? ""),
    });
    return Response.json(result, { status: result.ok ? 200 : 409 });
  } catch (err) {
    console.error("cell edit failed", err);
    return Response.json({ ok: false, message: "Couldn't update the sheet." }, { status: 503 });
  }
}

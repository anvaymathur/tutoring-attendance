import { removeStudentEntry } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

/** Remove one student from a day's list in the Student Log (a duplicate or mistaken sign-in). */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  if (!Number.isInteger(b.row) || typeof b.name !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.date)))
    return Response.json({ ok: false, message: "Bad request." }, { status: 400 });
  try {
    const result = await removeStudentEntry({ date: b.date, row: b.row, name: b.name });
    return Response.json(result, { status: result.ok ? 200 : 409 });
  } catch (err) {
    console.error("remove student entry failed", err);
    return Response.json({ ok: false, message: "Couldn't update the sheet." }, { status: 503 });
  }
}

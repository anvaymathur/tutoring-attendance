import { setExtraHours } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

/** Set a tutor's Extra Hours from the dashboard. */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  if (!Number.isInteger(b.row) || typeof b.name !== "string")
    return Response.json({ ok: false, message: "Bad request." }, { status: 400 });
  try {
    const result = await setExtraHours({ row: b.row, name: b.name, hours: Number(b.hours) });
    return Response.json(result, { status: result.ok ? 200 : 409 });
  } catch (err) {
    console.error("extra hours failed", err);
    return Response.json({ ok: false, message: "Couldn't update the sheet." }, { status: 503 });
  }
}

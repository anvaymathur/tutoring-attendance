import { addMember, validatePerson } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Add a tutor to the hour log without marking attendance. (Students are drop-in: they just sign in.) */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const person = validatePerson({ ...body, role: "tutor" }, { tutorEmailRequired: false });
  if (!person.ok) return Response.json({ ok: false, message: person.message }, { status: 400 });
  try {
    const result = await addMember({
      name: person.name,
      email: person.email,
      day: text(body.day, 20),
      grade: text(body.grade, 10),
      oneOnOne: text(body.oneOnOne, 40),
    });
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    console.error("add member failed", err);
    return Response.json({ ok: false, message: "Couldn't update the spreadsheet." }, { status: 503 });
  }
}

import { signIn, validatePerson } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

/** Admin marks someone present by hand (no code needed, email optional). */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const person = validatePerson(body, { tutorEmailRequired: false });
  if (!person.ok) return Response.json({ status: "error", message: person.message }, { status: 400 });
  try {
    const result = await signIn({
      name: person.name,
      email: person.email,
      role: person.role,
      confirmRow: Number.isInteger(body.confirmRow) ? body.confirmRow : undefined,
      forceNew: body.forceNew === true,
      note: "Added by admin",
    });
    return Response.json(result);
  } catch (err) {
    console.error("manual mark failed", err);
    return Response.json({ status: "error", message: "Couldn't update the attendance sheet." }, { status: 503 });
  }
}

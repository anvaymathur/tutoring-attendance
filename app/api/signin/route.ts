import { signInWithCode, validatePerson } from "@/lib/attendance";
import { NoSheetError } from "@/lib/store";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const person = validatePerson(body);
  if (!person.ok) return Response.json({ status: "error", message: person.message }, { status: 400 });
  if (!body.code) return Response.json({ status: "error", message: "Enter today's code." }, { status: 400 });
  try {
    const result = await signInWithCode(String(body.code), {
      name: person.name,
      email: person.email,
      role: person.role,
      confirmRow: Number.isInteger(body.confirmRow) ? body.confirmRow : undefined,
      forceNew: body.forceNew === true,
    });
    return Response.json(result, { status: result.status === "error" ? 400 : 200 });
  } catch (err) {
    if (err instanceof NoSheetError)
      return Response.json(
        { status: "error", message: "Sign-in isn't set up yet. Ask your coordinator to connect the attendance sheet." },
        { status: 503 },
      );
    console.error("sign-in failed", err);
    return Response.json(
      { status: "error", message: "Couldn't reach the attendance sheet. Please try again in a moment." },
      { status: 503 },
    );
  }
}

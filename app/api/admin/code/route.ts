import { generateCode } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";

export async function POST() {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  return Response.json({ code: await generateCode() });
}

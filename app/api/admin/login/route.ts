import { adminConfigured, checkPassword, startSession } from "@/lib/auth";

export async function POST(request: Request) {
  if (!adminConfigured())
    return Response.json({ message: "ADMIN_PASSWORD is not set on the server." }, { status: 500 });
  const body = await request.json().catch(() => ({}));
  if (!checkPassword(String(body.password ?? ""))) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return Response.json({ message: "Wrong password." }, { status: 401 });
  }
  await startSession();
  return Response.json({ ok: true });
}

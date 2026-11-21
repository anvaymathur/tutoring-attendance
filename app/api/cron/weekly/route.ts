import { closeFinishedWeek } from "@/lib/attendance";

/**
 * Weekly job (see vercel.json), run after Friday ends: tutors with a blank
 * cell for that week are marked absent. Vercel sends CRON_SECRET as a bearer token.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return Response.json({ message: "Unauthorized" }, { status: 401 });
  const result = await closeFinishedWeek();
  return Response.json(result ?? { week: null, marked: 0 });
}

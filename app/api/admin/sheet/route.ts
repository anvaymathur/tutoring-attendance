import { isAdmin } from "@/lib/auth";
import { googleConfigured, TUTOR_TAB } from "@/lib/config";
import { driveApiHelp, inspectSheet, parseSheetInput, setActiveSheet } from "@/lib/sheetconfig";
import { currentRoster } from "@/lib/sheetstate";
import { NoSheetError } from "@/lib/store";

/**
 * Connect a Google Sheet from a pasted link.
 * - already a tutor log: it becomes the sheet in use
 * - no tutor log yet: reply "needs-setup" so the dashboard can offer to format it
 */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  if (!googleConfigured())
    return Response.json(
      { status: "error", message: "Add the Google service account settings first (see the README)." },
      { status: 400 },
    );
  const body = await request.json().catch(() => ({}));
  const id = parseSheetInput(String(body.link ?? ""));
  if (!id) return Response.json({ status: "error", message: "That doesn't look like a Google Sheets link." }, { status: 400 });
  try {
    const info = await inspectSheet(id, TUTOR_TAB);
    if (info.access === "missing")
      return Response.json({ status: "error", message: "No spreadsheet found at that link." }, { status: 404 });
    if (info.access === "none")
      return Response.json({ status: "no-access", serviceEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL });
    if (!info.hasTutorLog) {
      const roster = await currentRoster().catch((err) => {
        if (err instanceof NoSheetError) return { days: [] as string[], tutors: [] };
        throw err;
      });
      return Response.json({
        status: "needs-setup",
        title: info.title,
        currentDays: roster.days,
        currentTutorCount: roster.tutors.length,
      });
    }
    await setActiveSheet(id);
    return Response.json({ status: "connected", title: info.title });
  } catch (err) {
    console.error("connect sheet failed", err);
    return Response.json({ status: "error", message: driveApiHelp(err) ?? "Couldn't connect to that sheet." }, { status: 503 });
  }
}

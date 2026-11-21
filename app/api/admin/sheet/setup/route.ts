import { isAdmin } from "@/lib/auth";
import { googleConfigured, TUTOR_TAB } from "@/lib/config";
import { formatSheet } from "@/lib/setup";
import { driveApiHelp, getActiveSheetId, inspectSheet, parseSheetInput, setActiveSheet } from "@/lib/sheetconfig";
import { currentRoster } from "@/lib/sheetstate";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Format a blank sheet as a tutor hour log, then start using it. */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  if (!googleConfigured()) return Response.json({ ok: false, message: "Google isn't set up." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const id = parseSheetInput(String(body.link ?? ""));
  const firstMonday = String(body.firstMonday ?? "");
  const weeks = Number(body.weeks);
  const days = DAY_NAMES.filter((d) => Array.isArray(body.days) && body.days.includes(d));
  if (!id) return Response.json({ ok: false, message: "That doesn't look like a Google Sheets link." }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstMonday) || new Date(`${firstMonday}T00:00:00Z`).getUTCDay() !== 1)
    return Response.json({ ok: false, message: "Pick the Monday of the first week." }, { status: 400 });
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 40)
    return Response.json({ ok: false, message: "Number of weeks must be between 1 and 40." }, { status: 400 });
  if (days.length === 0) return Response.json({ ok: false, message: "Choose at least one session day." }, { status: 400 });

  try {
    const info = await inspectSheet(id, TUTOR_TAB);
    if (info.access !== "ok")
      return Response.json(
        { ok: false, message: "The app can't open that sheet. Share it with the service account first." },
        { status: 403 },
      );
    if (info.hasTutorLog)
      return Response.json(
        { ok: false, message: `That sheet already has a "${TUTOR_TAB}" tab, so it wasn't changed.` },
        { status: 409 },
      );

    const current = await getActiveSheetId();
    const tutors = body.copyTutors === true && current && current !== id ? (await currentRoster()).tutors : [];
    const result = await formatSheet(id, { firstMonday, weeks, days, tutors });
    await setActiveSheet(id);
    return Response.json({ ok: true, title: info.title, ...result });
  } catch (err) {
    console.error("sheet setup failed", err);
    return Response.json(
      { ok: false, message: driveApiHelp(err) ?? "Formatting the sheet failed partway. Use a new blank sheet and try again." },
      { status: 503 },
    );
  }
}

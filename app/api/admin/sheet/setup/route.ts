import { isAdmin } from "@/lib/auth";
import { googleConfigured, TUTOR_TAB } from "@/lib/config";
import { formatSheet, MAX_WEEKS, mondayOf, weekCount } from "@/lib/setup";
import { driveApiHelp, inspectSheet, parseSheetInput, setActiveSheet } from "@/lib/sheetconfig";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/**
 * Format a blank sheet as a tutor hour log for a new term, then start using it.
 * Columns cover every week from the first week to the last week chosen.
 * No tutors are added: they're added from the dashboard or on first sign-in.
 */
export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  if (!googleConfigured()) return Response.json({ ok: false, message: "Google isn't set up." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const id = parseSheetInput(String(body.link ?? ""));
  const firstWeek = String(body.firstWeek ?? "");
  const lastWeek = String(body.lastWeek ?? "");
  const days = DAY_NAMES.filter((d) => Array.isArray(body.days) && body.days.includes(d));
  if (!id) return Response.json({ ok: false, message: "That doesn't look like a Google Sheets link." }, { status: 400 });
  if (!isDate(firstWeek) || !isDate(lastWeek))
    return Response.json({ ok: false, message: "Choose the first and last week." }, { status: 400 });
  const firstMonday = mondayOf(firstWeek);
  const lastMonday = mondayOf(lastWeek);
  const weeks = weekCount(firstMonday, lastMonday);
  if (weeks < 1) return Response.json({ ok: false, message: "The last week must be on or after the first week." }, { status: 400 });
  if (weeks > MAX_WEEKS)
    return Response.json({ ok: false, message: `That's ${weeks} weeks; the most is ${MAX_WEEKS}.` }, { status: 400 });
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
    const result = await formatSheet(id, { firstMonday, lastMonday, days });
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

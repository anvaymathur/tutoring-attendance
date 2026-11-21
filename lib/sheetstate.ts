import { googleConfigured, TUTOR_TAB, today } from "./config";
import { getActiveSheetId } from "./sheetconfig";
import { getStore } from "./store";
import { parseLayout } from "./weeklylog";

export type SheetState = {
  /** "local" = no Google credentials, data saved in .data/sheets.json. */
  mode: "local" | "google";
  id: string | null;
  url: string | null;
  serviceEmail: string | null;
};

export async function sheetState(): Promise<SheetState> {
  if (!googleConfigured()) return { mode: "local", id: null, url: null, serviceEmail: null };
  const id = await getActiveSheetId();
  return {
    mode: "google",
    id,
    url: id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : null,
    serviceEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null,
  };
}

/** Tutors and day sections of the connected sheet, for carrying over into a new one. */
export async function currentRoster() {
  const grid = (await getStore().read([TUTOR_TAB]))[TUTOR_TAB];
  const layout = parseLayout(grid, today());
  return {
    days: layout.sections.map((s) => s.day),
    tutors: layout.tutors.map((t) => ({
      rawName: t.rawName,
      rawEmail: t.rawEmail,
      grade: t.grade,
      oneOnOne: t.oneOnOne,
      day: t.day,
    })),
  };
}

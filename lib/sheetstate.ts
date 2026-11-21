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

/** Day sections of the connected sheet (e.g. ["Tuesday", "Thursday"]), to suggest for a new one. */
export async function currentDays(): Promise<string[]> {
  const grid = (await getStore().read([TUTOR_TAB]))[TUTOR_TAB];
  return parseLayout(grid, today()).sections.map((s) => s.day);
}

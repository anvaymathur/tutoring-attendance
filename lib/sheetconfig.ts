/**
 * Which Google Sheet the app uses.
 *
 * The choice made in the dashboard is remembered on the spreadsheet itself as
 * a private Drive "app property" that only this service account can see, so
 * no extra database is needed. Falls back to GOOGLE_SHEET_ID.
 */
import { DRIVE, google, GoogleApiError, SHEETS } from "./google";

const ACTIVE_KEY = "attendanceActive";
const ACTIVATED_AT = "attendanceActivatedAt";
const CACHE_MS = 30_000;

let cache: { id: string | null; at: number } | null = null;

/** Pull the spreadsheet ID out of a pasted link (or accept a bare ID). */
export function parseSheetInput(input: string): string | null {
  const s = input.trim();
  const fromUrl = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(s);
  if (fromUrl) return fromUrl[1];
  return /^[a-zA-Z0-9_-]{25,}$/.test(s) ? s : null;
}

type DriveFile = { id: string; name: string; appProperties?: Record<string, string> };

async function findActive(): Promise<DriveFile[]> {
  const q = `appProperties has { key='${ACTIVE_KEY}' and value='true' } and trashed=false`;
  const data = await google<{ files: DriveFile[] }>(
    "GET",
    `${DRIVE}?q=${encodeURIComponent(q)}&fields=files(id,name,appProperties)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=20`,
  );
  return data.files.sort((a, b) =>
    (b.appProperties?.[ACTIVATED_AT] ?? "").localeCompare(a.appProperties?.[ACTIVATED_AT] ?? ""),
  );
}

/** The spreadsheet in use, or null if none has been chosen. */
export async function getActiveSheetId(): Promise<string | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.id;
  let id: string | null = null;
  try {
    id = (await findActive())[0]?.id ?? null;
  } catch (err) {
    // Drive API not enabled yet: keep working from the environment setting.
    if (!(err instanceof GoogleApiError && err.status === 403)) throw err;
  }
  id ??= process.env.GOOGLE_SHEET_ID || null;
  cache = { id, at: Date.now() };
  return id;
}

export function driveApiHelp(err: unknown): string | null {
  if (err instanceof GoogleApiError && err.status === 403 && /drive api|has not been used|is disabled/i.test(err.message))
    return "The Google Drive API isn't enabled for this Google Cloud project. Enable it in Google Cloud Console (APIs & Services → Google Drive API → Enable), wait a minute, and try again.";
  return null;
}

/** Make `id` the spreadsheet the app uses. */
export async function setActiveSheet(id: string): Promise<void> {
  const previous = await findActive();
  await google("PATCH", `${DRIVE}/${id}?supportsAllDrives=true&fields=id`, {
    appProperties: { [ACTIVE_KEY]: "true", [ACTIVATED_AT]: new Date().toISOString() },
  });
  for (const f of previous) {
    if (f.id === id) continue;
    await google("PATCH", `${DRIVE}/${f.id}?supportsAllDrives=true&fields=id`, {
      appProperties: { [ACTIVE_KEY]: null, [ACTIVATED_AT]: null },
    }).catch(() => {}); // Unshared since: nothing to clear.
  }
  cache = { id, at: Date.now() };
}

export type SheetInfo =
  | { access: "ok"; id: string; title: string; tabs: string[]; hasTutorLog: boolean; blank: boolean }
  | { access: "none"; id: string }
  | { access: "missing"; id: string };

/** Can the service account open this spreadsheet, and what's in it? */
export async function inspectSheet(id: string, tutorTab: string): Promise<SheetInfo> {
  try {
    const meta = await google<{ properties: { title: string }; sheets: { properties: { title: string } }[] }>(
      "GET",
      `${SHEETS}/${id}?fields=properties.title,sheets.properties.title`,
    );
    const tabs = meta.sheets.map((s) => s.properties.title);
    const ranges = tabs.map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'!A1:Z5`)}`).join("&");
    const values = await google<{ valueRanges: { values?: string[][] }[] }>(
      "GET",
      `${SHEETS}/${id}/values:batchGet?${ranges}`,
    );
    const blank = values.valueRanges.every((v) => !v.values?.some((r) => r.some((c) => String(c).trim())));
    const logIndex = tabs.indexOf(tutorTab);
    const hasTutorLog = logIndex >= 0 && Boolean(values.valueRanges[logIndex].values?.length);
    return { access: "ok", id, title: meta.properties.title, tabs, hasTutorLog, blank };
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 404) return { access: "missing", id };
    if (err instanceof GoogleApiError && err.status === 403) return { access: "none", id };
    throw err;
  }
}

export const TZ = process.env.TIMEZONE || "America/New_York";
export const HOURS_PER_SESSION = Number(process.env.HOURS_PER_SESSION || 1);
export const ORG_NAME = process.env.ORG_NAME || "Tutoring Attendance";

/** Today's date (YYYY-MM-DD) in the configured timezone. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Human-readable local timestamp, e.g. "2026-11-15 16:32:10". */
export function timestamp(): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
  return `${today()} ${time}`;
}

/** Service account credentials are set. The sheet itself is chosen in the dashboard (or GOOGLE_SHEET_ID). */
export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY);
}

/** Name of the spreadsheet tab that holds the weekly tutor hour log. */
export const TUTOR_TAB = process.env.TUTOR_TAB || "Weekly Log";

/** Shift a YYYY-MM-DD date by a number of days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Weekday name ("Tuesday") of a YYYY-MM-DD date. */
export function weekdayOf(date: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

/** Spreadsheet tab that logs which students came each day. */
export const STUDENT_LOG_TAB = "Student Log";

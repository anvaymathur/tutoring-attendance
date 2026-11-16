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

export function googleConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_SHEET_ID &&
      process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
      process.env.GOOGLE_PRIVATE_KEY,
  );
}

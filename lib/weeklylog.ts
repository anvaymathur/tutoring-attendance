/**
 * Understands the layout of the tutor hour log:
 *
 *   Hours | Day of the Week and Assigned Tutors | Email | Tutoring Grade | 1 on 1 Tutoring | Sep 28 - Oct 2 | ... | Extra Hours
 *   Tuesday                                                              (section row)
 *   =SUMOFHOURS(E3:Q3, R3) | Name | email | 12 | YES | P | A | N | ...
 *   Thursday
 *   ...
 *
 * One column per week; each tutor has one cell per week holding
 * P (present), A (absent), N (notified absence), "." or N/A.
 */
import { addDays } from "./config";
import { colLetter, type Grid } from "./store";

export type Week = { col: number; label: string; start: string; end: string };
export type Section = { day: string; row: number; lastRow: number };
export type TutorRow = {
  row: number;
  day: string;
  /** Name with notes like "- Exec" or "(first 2 weeks)" removed. */
  name: string;
  /** The name cell exactly as written, e.g. "Jane Doe - Exec". */
  rawName: string;
  /** Other spellings to match against (e.g. the name shown in the email column). */
  aliases: string[];
  email: string;
  /** The email cell exactly as written (may be a contact name instead of an address). */
  rawEmail: string;
  grade: string;
  oneOnOne: string;
  extra: number;
  marks: string[];
};
export type Layout = {
  cols: { hours: number; name: number; email: number; grade: number; oneOnOne: number; extra: number };
  weeks: Week[];
  sections: Section[];
  tutors: TutorRow[];
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const WEEK_RE = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})\s*[-–—]\s*(?:([A-Za-z]{3,9})\.?\s+)?(\d{1,2})$/;

const at = (row: string[] | undefined, i: number) => (i < 0 ? "" : (row?.[i] ?? "")).trim();
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** "Jane Doe - Exec" / "Sam Lee (first 2 weeks thursday)" -> the bare name. */
export function cleanName(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+-\s*exec\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Week labels carry no year, so pick the year that lands closest to today. */
const shiftYear = (date: string, years: number) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;

/** Parse "Nov 9 - Nov 13" as falling in `year` (adjusted afterwards; labels carry no year). */
function parseWeek(label: string, col: number, year: number): Week | null {
  const m = WEEK_RE.exec(label.trim());
  if (!m) return null;
  const m1 = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
  const m2 = m[3] ? MONTHS.indexOf(m[3].slice(0, 3).toLowerCase()) : m1;
  if (m1 < 0 || m2 < 0) return null;
  return {
    col,
    label: label.trim(),
    start: iso(year, m1, Number(m[2])),
    end: iso(m2 < m1 ? year + 1 : year, m2, Number(m[4])),
  };
}

/**
 * Give the week columns real years. Columns run left to right in date order, so
 * a column that would fall well before the one on its left is in the next year
 * ("Dec 14 - Dec 18" then "Jan 4 - Jan 8"). The whole run is then placed in the
 * year that puts it on, or closest to, today.
 */
function placeWeeks(weeks: Week[], today: string): Week[] {
  const shift = (w: Week, years: number): Week => ({
    ...w,
    start: shiftYear(w.start, years),
    end: shiftYear(w.end, years),
  });
  const out: Week[] = [];
  for (const w of weeks) {
    let placed = w;
    const prev = out[out.length - 1];
    if (prev) while (placed.start < addDays(prev.start, -60)) placed = shift(placed, 1);
    out.push(placed);
  }
  if (out.length === 0) return out;
  const distance = (k: number) => {
    const first = shiftYear(out[0].start, k);
    const last = shiftYear(out[out.length - 1].end, k);
    if (today < first) return Date.parse(first) - Date.parse(today);
    if (today > last) return Date.parse(today) - Date.parse(last);
    return 0;
  };
  const best = [0, 1, -1, 2, -2].reduce((a, k) => (distance(k) < distance(a) ? k : a), 0);
  return best === 0 ? out : out.map((w) => shift(w, best));
}

export function parseLayout(grid: Grid, today: string): Layout {
  const header = (grid[0] ?? []).map((h) => h.trim());
  const find = (re: RegExp, fallback: number) => {
    const i = header.findIndex((h) => re.test(h));
    return i >= 0 ? i : fallback;
  };
  const cols = {
    hours: find(/^hours$/i, 0),
    name: find(/tutor|name/i, 1),
    email: find(/e-?mail/i, 2),
    grade: find(/grade/i, -1),
    oneOnOne: find(/1\s*on\s*1|one\s*on\s*one/i, -1),
    extra: find(/extra/i, -1),
  };
  const year = Number(today.slice(0, 4));
  const weeks = placeWeeks(
    header.map((h, i) => parseWeek(h, i, year)).filter((w): w is Week => w !== null),
    today,
  );

  const sections: Section[] = [];
  const tutors: TutorRow[] = [];
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    const first = at(row, cols.hours).toLowerCase();
    const rawName = at(row, cols.name);
    if (DAYS.includes(first) && !rawName) {
      sections.push({ day: first[0].toUpperCase() + first.slice(1), row: r, lastRow: r });
      continue;
    }
    if (!rawName || sections.length === 0) continue;
    const section = sections[sections.length - 1];
    section.lastRow = r;
    const emailCell = at(row, cols.email);
    const isEmail = emailCell.includes("@");
    // The email column sometimes shows a contact name ("Jane Doe [Student]") instead.
    const contactName = isEmail ? "" : cleanName(emailCell.replace(/\[[^\]]*\]/g, " "));
    const name = cleanName(rawName);
    tutors.push({
      row: r,
      day: section.day,
      name,
      rawName,
      rawEmail: emailCell,
      aliases: contactName && contactName.toLowerCase() !== name.toLowerCase() ? [name, contactName] : [name],
      email: isEmail ? emailCell.toLowerCase() : "",
      grade: at(row, cols.grade).replace(/\.0$/, ""),
      oneOnOne: at(row, cols.oneOnOne),
      extra: Number(at(row, cols.extra)) || 0,
      marks: weeks.map((w) => at(row, w.col).toUpperCase()),
    });
  }
  return { cols, weeks, sections, tutors };
}

/** The week column a date belongs to (Monday through the following Sunday). */
export function weekIndexFor(layout: Layout, date: string): number {
  return layout.weeks.findIndex((w) => date >= w.start && date <= addDays(w.start, 6));
}

/** "Nov 16 - Nov 20" for the Monday-to-Friday week containing `date`. */
export function weekLabelFor(date: string): string {
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const fmt = (d: string) => {
    const [, m, day] = d.split("-").map(Number);
    return `${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${day}`;
  };
  const monday = addDays(date, -dow);
  return `${fmt(monday)} - ${fmt(addDays(monday, 4))}`;
}

/**
 * The hours formula for a tutor row, matching the sheet's own convention:
 * count the P's across the week columns and add the Extra Hours cell.
 */
export function hoursFormula(layout: Layout, row: number, useNamedFunction: boolean): string {
  if (layout.weeks.length === 0) return "";
  const firstWeek = Math.min(...layout.weeks.map((w) => w.col));
  const lastWeek = Math.max(...layout.weeks.map((w) => w.col));
  const start = layout.cols.oneOnOne === firstWeek - 1 ? layout.cols.oneOnOne : firstWeek;
  const range = `${colLetter(start)}${row + 1}:${colLetter(lastWeek)}${row + 1}`;
  const extra = layout.cols.extra >= 0 ? `${colLetter(layout.cols.extra)}${row + 1}` : "";
  if (useNamedFunction && extra) return `=SUMOFHOURS(${range}, ${extra})`;
  return `=COUNTIF(${range},"P")${extra ? `+N(${extra})` : ""}`;
}

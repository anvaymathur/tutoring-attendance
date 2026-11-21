/**
 * Layout of the "Student Log" tab: a log of who came each day (drop-in, so
 * there's no fixed roster). Each day gets a Name/Email column pair:
 *
 *   row 1  | Nov 16 - Nov 20                          |   week, spanning its days
 *   row 2  | Tue, Nov 17, 2026  | Thu, Nov 19, 2026   |   the day
 *   row 3  | 12 students        | 9 students          |   live count (formula)
 *   row 4  | Name     | Email   | Name     | Email    |
 *   row 5+ | one student per row, in sign-in order     |
 */
import { colLetter, type Grid } from "./store";

export const ROW_WEEK = 0;
export const ROW_DAY = 1;
export const ROW_COUNT = 2;
export const ROW_HEAD = 3;
export const FIRST_ENTRY = 4;

export type StudentEntry = { row: number; name: string; email: string };
export type StudentDay = { date: string; label: string; week: string; col: number; entries: StudentEntry[] };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_RE = /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/;

const at = (row: string[] | undefined, i: number) => (row?.[i] ?? "").trim();

/** "Tue, Nov 17, 2026" for 2026-11-17. The year keeps the date unambiguous. */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

function parseDayLabel(text: string): string | null {
  const m = DAY_RE.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
}

/** Live "12 students" count for the day whose name column is `col`. */
export function countFormula(col: number): string {
  const range = `${colLetter(col)}${FIRST_ENTRY + 1}:${colLetter(col)}`;
  return `=COUNTA(${range})&IF(COUNTA(${range})=1," student"," students")`;
}

export function parseStudentLog(grid: Grid): StudentDay[] {
  const header = grid[ROW_DAY] ?? [];
  const days: StudentDay[] = [];
  let week = "";
  header.forEach((text, col) => {
    const date = parseDayLabel(text);
    if (!date) return;
    week = at(grid[ROW_WEEK], col) || week; // the week label sits over the week's first day
    const entries: StudentEntry[] = [];
    for (let r = FIRST_ENTRY; r < grid.length; r++) {
      const name = at(grid[r], col);
      const email = at(grid[r], col + 1);
      if (name || email) entries.push({ row: r, name, email });
    }
    days.push({ date, label: text.trim(), week, col, entries });
  });
  return days;
}

/** Column for a new day: two to the right of the last day used. */
export function nextDayColumn(days: StudentDay[]): number {
  return days.length ? Math.max(...days.map((d) => d.col)) + 2 : 0;
}

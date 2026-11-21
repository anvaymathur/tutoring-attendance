import { randomInt } from "node:crypto";
import { addDays, HOURS_PER_SESSION, timestamp, today, TUTOR_TAB, weekdayOf } from "./config";
import { colLetter, getStore, type CellWrite, type Grid } from "./store";
import {
  hoursFormula,
  parseLayout,
  weekIndexFor,
  weekLabelFor,
  type Layout,
  type TutorRow,
} from "./weeklylog";

export type Role = "tutor" | "student";

const STUDENT_TAB = "Students";
const LOG_TAB = "Sign-in Log";
const CLOSED_TAB = "Closed Weeks";
// Students tab: Name | Email | Joined | Sessions Attended | one column per session date
const S_NAME = 0;
const S_EMAIL = 1;
const S_JOINED = 2;
const S_FIRST_DATE = 4;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRESENT = "Present";

const cell = (row: string[] | undefined, i: number) => (i < 0 ? "" : (row?.[i] ?? "")).trim();
const normEmail = (s: string) => s.trim().toLowerCase();
const isPresent = (v: string) => v.trim().toLowerCase() === "present";
const isExcused = (v: string) => v.trim().toLowerCase().startsWith("exc");

// --- Names -----------------------------------------------------------------

const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[-–—]/g, " ")
    .replace(/[^\p{L}\p{N}\s']/gu, "")
    .replace(/\s+/g, " ")
    .trim();
const tokenKey = (s: string) => normName(s).split(" ").sort().join(" ");
/** Same name, ignoring capitals, spacing and hyphens. Word order matters: see similarName. */
const sameName = (a: string, b: string) => normName(a) === normName(b);

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Close enough to ask "Is this you?": a likely typo, a short form on the roster
 * ("Sam L" for "Sam Lee"), or the same words in another order ("Lee Sam").
 */
function similarName(typed: string, listed: string): boolean {
  const a = normName(typed);
  const b = normName(listed);
  if (!a || !b) return false;
  if (tokenKey(a) === tokenKey(b)) return true;
  if (a.length >= 5 && levenshtein(a, b) <= 2) return true;
  const ta = a.split(" ");
  const tb = b.split(" ");
  if (ta[0] !== tb[0]) return false;
  const covers = (short: string[], long: string[]) => short.every((s) => long.some((l) => l.startsWith(s)));
  return covers(tb, ta) || covers(ta, tb);
}

// --- One writer at a time ----------------------------------------------------
// Reads are followed by writes to specific rows, so overlapping requests on
// the same server instance are run one after another.

let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------------------
// Daily code
// ---------------------------------------------------------------------------

// No 0/O, 1/I/L — easy to read off a whiteboard.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function codeFor(codes: Grid, date: string): string | null {
  for (let i = codes.length - 1; i >= 1; i--) {
    if (cell(codes[i], 0) === date && cell(codes[i], 1)) return cell(codes[i], 1);
  }
  return null;
}

/** Create a fresh code for today (replacing any earlier one). */
export async function generateCode(): Promise<string> {
  let code = "";
  for (let i = 0; i < 5; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  await getStore().appendRow("Codes", [today(), code, timestamp()]);
  return code;
}

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

export type SignInInput = {
  name: string;
  email: string;
  role: Role;
  /** Row of the roster entry the person confirmed as themselves. */
  confirmRow?: number;
  /** The person said the suggested roster entry is not them. */
  forceNew?: boolean;
  /** Free-text note for the log (e.g. "Added by admin"). */
  note?: string;
};

export type SignInResult =
  | {
      status: "ok" | "already";
      name: string;
      role: Role;
      isNew: boolean;
      sessions: number;
      hours: number;
      /** Already present this week and signed in on another day: see an exec about an extra hour. */
      secondDay?: boolean;
    }
  | { status: "confirm"; suggestion: string; detail: string; row: number; reason: "similar" | "email-differs" }
  | { status: "error"; message: string };

export function validatePerson(
  input: { name?: unknown; email?: unknown; role?: unknown },
  opts: { tutorEmailRequired?: boolean } = {},
): { ok: true; name: string; email: string; role: Role } | { ok: false; message: string } {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  const email = normEmail(String(input.email ?? ""));
  const role = input.role;
  if (role !== "tutor" && role !== "student") return { ok: false, message: "Choose tutor or student." };
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name))
    return { ok: false, message: "Enter your full name." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, message: "That email doesn't look right." };
  if (!email && role === "tutor" && opts.tutorEmailRequired !== false)
    return { ok: false, message: "Tutors need to enter an email so hours are credited to the right person." };
  return { ok: true, name, email, role };
}

const SIGNIN_TABS = [TUTOR_TAB, STUDENT_TAB, LOG_TAB];

/** Check the whiteboard code, then sign the person in. */
export function signInWithCode(code: string, input: SignInInput): Promise<SignInResult> {
  return exclusive(async () => {
    const grids = await getStore().read(["Codes", ...SIGNIN_TABS]);
    const expected = codeFor(grids.Codes, today());
    if (!expected) return { status: "error", message: "Sign-in isn't open yet today. Ask your coordinator." };
    if (normalizeCode(code) !== expected)
      return { status: "error", message: "That code isn't right. Check the whiteboard and try again." };
    return input.role === "tutor" ? tutorSignIn(input, grids) : studentSignIn(input, grids);
  });
}

/** Sign someone in without a code (used by the admin dashboard). */
export function signIn(input: SignInInput): Promise<SignInResult> {
  return exclusive(async () => {
    const grids = await getStore().read(SIGNIN_TABS);
    return input.role === "tutor" ? tutorSignIn(input, grids) : studentSignIn(input, grids);
  });
}

const STALE: SignInResult = { status: "error", message: "The list just changed. Please try again." };

// --- Tutors: weekly hour log -------------------------------------------------

async function usesNamedFunction(): Promise<boolean> {
  const formulas = await getStore().readFormulas(TUTOR_TAB);
  return formulas.some((r) => r.some((c) => /SUMOFHOURS/i.test(c)));
}

/**
 * Add a column for the week containing `date`: in date order among the week
 * columns (a week skipped when the sheet was set up), otherwise just before "Extra Hours".
 */
async function addWeekColumn(layout: Layout, grid: Grid, date: string): Promise<void> {
  const store = getStore();
  const lastWeek = layout.weeks.length ? Math.max(...layout.weeks.map((w) => w.col)) : -1;
  const headerLength = (grid[0] ?? []).length;
  const later = layout.weeks.filter((w) => w.start > date).sort((a, b) => a.col - b.col)[0];
  const at = later
    ? later.col
    : layout.cols.extra >= 0
      ? layout.cols.extra
      : lastWeek >= 0
        ? lastWeek + 1
        : headerLength;
  if (at < headerLength) await store.insertColumn(TUTOR_TAB, at);

  const writes: CellWrite[] = [{ row: 0, col: at, value: weekLabelFor(date) }];
  // Section rows number the weeks (4, 5, 6 ...); continue the sequence.
  for (const s of layout.sections) {
    const prev = Number(cell(grid[s.row], at - 1));
    if (at > 0 && Number.isFinite(prev) && prev > 0) writes.push({ row: s.row, col: at, value: String(prev + 1) });
  }
  await store.writeCells(TUTOR_TAB, writes);

  // Existing hour formulas stop one column short now; extend them.
  const formulas = await store.readFormulas(TUTOR_TAB);
  const named = formulas.some((r) => r.some((c) => /SUMOFHOURS/i.test(c)));
  const fresh = parseLayout((await store.read([TUTOR_TAB]))[TUTOR_TAB], date);
  await store.writeCells(
    TUTOR_TAB,
    fresh.tutors
      .filter((t) => cell(formulas[t.row], fresh.cols.hours).startsWith("="))
      .map((t) => ({ row: t.row, col: fresh.cols.hours, value: hoursFormula(fresh, t.row, named), formula: true })),
  );
}

/** Numbers like grades are stored as numbers so the sheet's colour rules (=D6=11) match. */
const asNumber = (v: string): string | number => (/^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v);

/**
 * Put a tutor at the end of a day's section. Uses a blank, already formatted row
 * there if one is free; otherwise inserts a row. Returns the row index.
 */
async function addTutorRow(
  layout: Layout,
  grid: Grid,
  member: { name: string; email: string; day: string; grade?: string; oneOnOne?: string },
  presentCol: number,
): Promise<number> {
  const store = getStore();
  const section = layout.sections.find((s) => s.day === member.day) ?? layout.sections[0];
  if (!section) throw new Error(`"${TUTOR_TAB}" has no day sections (e.g. a row that says Tuesday).`);
  const named = await usesNamedFunction();
  const row = section.lastRow + 1;
  const next = layout.sections.find((s) => s.row > section.row);
  // Rows past the end of the data come back missing from the sheet: those are blank too.
  const free =
    (!next || row < next.row) &&
    !cell(grid[row], layout.cols.name) &&
    !cell(grid[row], layout.cols.hours) &&
    !cell(grid[row], layout.cols.email);
  // A new row copies the formatting of the row above, unless that's the grey day row.
  if (!free) await store.insertRow(TUTOR_TAB, row, section.lastRow !== section.row);
  const writes: CellWrite[] = [{ row, col: layout.cols.name, value: member.name }];
  if (member.email) writes.push({ row, col: layout.cols.email, value: member.email });
  if (member.grade && layout.cols.grade >= 0)
    writes.push({ row, col: layout.cols.grade, value: asNumber(member.grade) });
  if (member.oneOnOne && layout.cols.oneOnOne >= 0)
    writes.push({ row, col: layout.cols.oneOnOne, value: member.oneOnOne });
  if (presentCol >= 0) writes.push({ row, col: presentCol, value: "P" });
  const formula = hoursFormula(layout, row, named);
  if (formula) writes.push({ row, col: layout.cols.hours, value: formula, formula: true });
  await store.writeCells(TUTOR_TAB, writes);
  return row;
}

async function tutorSignIn(input: SignInInput, grids: Record<string, Grid>): Promise<SignInResult> {
  const store = getStore();
  const date = today();
  const todayDay = weekdayOf(date);
  const email = normEmail(input.email);
  let grid = grids[TUTOR_TAB];
  let layout = parseLayout(grid, date);
  // When a name appears under two days, prefer the one for today.
  const prefer = (list: TutorRow[]) => list.find((t) => t.day === todayDay) ?? list[0];
  const confirm = (t: TutorRow, reason: "similar" | "email-differs"): SignInResult => ({
    status: "confirm",
    suggestion: t.name,
    detail: `${t.day} tutor`,
    row: t.row,
    reason,
  });

  // --- Find the tutor on the log ---------------------------------------------
  let match: TutorRow | undefined;
  if (input.confirmRow !== undefined) {
    match = layout.tutors.find((t) => t.row === input.confirmRow);
    if (!match || !match.aliases.some((a) => sameName(a, input.name))) return STALE;
  } else {
    if (email) {
      const byEmail = layout.tutors.filter((t) => t.email === email);
      if (byEmail.length) match = prefer(byEmail);
    }
    if (!match) {
      const same = layout.tutors.filter((t) => t.aliases.some((a) => sameName(a, input.name)));
      const compatible = same.filter((t) => !email || !t.email || t.email === email);
      if (compatible.length) match = prefer(compatible);
      else if (!input.forceNew) {
        if (same.length) return confirm(prefer(same), "email-differs");
        const close = layout.tutors.filter((t) => t.aliases.some((a) => similarName(input.name, a)));
        if (close.length) return confirm(prefer(close), "similar");
      }
    }
  }

  // --- Find (or add) this week's column -----------------------------------
  let wi = weekIndexFor(layout, date);
  if (wi === -1) {
    // Before the term's first week (e.g. a sheet set up ahead of time): don't add columns.
    const first = [...layout.weeks].sort((a, b) => a.start.localeCompare(b.start))[0];
    if (first && date < first.start)
      return { status: "error", message: `Tutor sign-in for this term starts the week of ${first.label}.` };
    await addWeekColumn(layout, grid, date);
    grid = (await store.read([TUTOR_TAB]))[TUTOR_TAB];
    layout = parseLayout(grid, date);
    wi = weekIndexFor(layout, date);
    if (wi === -1) throw new Error("Could not add a column for this week.");
    if (match) match = layout.tutors.find((t) => t.row === match!.row);
  }
  const week = layout.weeks[wi];

  const log = (name: string, rowEmail: string, note: string) =>
    store.appendRow(LOG_TAB, [timestamp(), date, name, rowEmail || email, "Tutor", note]);
  const notes = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("; ");

  // --- New tutor: add a row under today's day, present this week only -------
  if (!match) {
    const day = (layout.sections.find((s) => s.day === todayDay) ?? layout.sections[0])?.day ?? todayDay;
    await addTutorRow(layout, grid, { name: input.name, email, day }, week.col);
    await log(input.name, email, notes(`New — added under ${day}`, input.note));
    return { status: "ok", name: input.name, role: "tutor", isNew: true, sessions: 1, hours: HOURS_PER_SESSION };
  }

  // --- Existing tutor ---------------------------------------------------------
  const tutor = match;
  const mine = grids[LOG_TAB].filter((r) => cell(r, 4) === "Tutor" && sameName(cell(r, 2), tutor.name));
  const present = tutor.marks.filter((m) => m === "P").length;
  const result = (status: "ok" | "already", sessions: number, secondDay = false): SignInResult => ({
    status,
    name: tutor.name,
    role: "tutor",
    isNew: false,
    sessions,
    hours: sessions * HOURS_PER_SESSION + tutor.extra,
    secondDay,
  });

  if (tutor.marks[wi] === "P") {
    // Already present this week. A sign-in on another day is a second session:
    // extra hours are added by an exec, so log it for them and tell the tutor.
    if (mine.some((r) => cell(r, 1) === date)) return result("already", present);
    await log(tutor.name, tutor.email, notes("Second day this week — add an extra hour if approved", input.note));
    return result("already", present, true);
  }

  const writes: CellWrite[] = [{ row: tutor.row, col: week.col, value: "P" }];
  if (email && !cell(grid[tutor.row], layout.cols.email))
    writes.push({ row: tutor.row, col: layout.cols.email, value: email });
  if (!cell(grid[tutor.row], layout.cols.hours)) {
    // Rows typed in by hand may not have the hours formula yet.
    const formula = hoursFormula(layout, tutor.row, await usesNamedFunction());
    if (formula) writes.push({ row: tutor.row, col: layout.cols.hours, value: formula, formula: true });
  }
  await store.writeCells(TUTOR_TAB, writes);
  await log(tutor.name, tutor.email, notes(input.note));
  return result("ok", present + 1);
}

// --- Students: one column per session date -----------------------------------

const studentFormula = (row: number) =>
  `=COUNTIF(${colLetter(S_FIRST_DATE)}${row + 1}:${row + 1},"${PRESENT}")`;

async function studentSignIn(input: SignInInput, grids: Record<string, Grid>): Promise<SignInResult> {
  const store = getStore();
  const date = today();
  const grid = grids[STUDENT_TAB];
  const email = normEmail(input.email);
  const rows = grid.map((r, i) => ({ r, i })).filter(({ r, i }) => i > 0 && cell(r, S_NAME));
  const confirm = (i: number, reason: "similar" | "email-differs"): SignInResult => ({
    status: "confirm",
    suggestion: cell(grid[i], S_NAME),
    detail: "Student",
    row: i,
    reason,
  });

  let rowIndex = -1;
  if (input.confirmRow !== undefined) {
    if (!sameName(cell(grid[input.confirmRow], S_NAME), input.name)) return STALE;
    rowIndex = input.confirmRow;
  } else {
    if (email) rowIndex = rows.find(({ r }) => normEmail(cell(r, S_EMAIL)) === email)?.i ?? -1;
    if (rowIndex === -1) {
      const same = rows.filter(({ r }) => sameName(cell(r, S_NAME), input.name));
      const compatible = same.find(
        ({ r }) => !email || !cell(r, S_EMAIL) || normEmail(cell(r, S_EMAIL)) === email,
      );
      if (compatible) rowIndex = compatible.i;
      else if (!input.forceNew) {
        if (same.length) return confirm(same[0].i, "email-differs");
        const close = rows.find(({ r }) => similarName(input.name, cell(r, S_NAME)));
        if (close) return confirm(close.i, "similar");
      }
    }
  }

  // Make sure today's column exists.
  const header = grid[0] ?? [];
  let dateCol = header.findIndex((h, i) => i >= S_FIRST_DATE && h.trim() === date);
  if (dateCol === -1) {
    dateCol = Math.max(header.length, S_FIRST_DATE);
    await store.writeCells(STUDENT_TAB, [{ row: 0, col: dateCol, value: date }]);
  }

  let isNew = false;
  let already = false;
  let name = input.name;
  let rowValues: string[];
  if (rowIndex === -1) {
    // New student: add a row, present today, nothing recorded for earlier days.
    isNew = true;
    rowValues = Array(dateCol + 1).fill("");
    rowValues[S_NAME] = input.name;
    rowValues[S_EMAIL] = email;
    rowValues[S_JOINED] = date;
    rowValues[dateCol] = PRESENT;
    const newRow = await store.appendRow(STUDENT_TAB, rowValues);
    await store.writeCells(STUDENT_TAB, [{ row: newRow, col: 3, value: studentFormula(newRow), formula: true }]);
  } else {
    rowValues = [...grid[rowIndex]];
    name = cell(rowValues, S_NAME);
    already = isPresent(cell(rowValues, dateCol));
    const writes: CellWrite[] = [];
    if (!already) writes.push({ row: rowIndex, col: dateCol, value: PRESENT });
    if (email && !cell(rowValues, S_EMAIL)) writes.push({ row: rowIndex, col: S_EMAIL, value: email });
    if (!cell(rowValues, 3)) writes.push({ row: rowIndex, col: 3, value: studentFormula(rowIndex), formula: true });
    await store.writeCells(STUDENT_TAB, writes);
    while (rowValues.length <= dateCol) rowValues.push("");
    rowValues[dateCol] = PRESENT;
  }

  if (!already) {
    const note = [isNew ? "New — added to roster" : "", input.note ?? ""].filter(Boolean).join("; ");
    await store.appendRow(LOG_TAB, [timestamp(), date, name, cell(rowValues, S_EMAIL) || email, "Student", note]);
  }
  const sessions = rowValues.filter((v, i) => i >= S_FIRST_DATE && isPresent(v)).length;
  return { status: already ? "already" : "ok", name, role: "student", isNew, sessions, hours: 0 };
}

// ---------------------------------------------------------------------------
// Adding members from the dashboard
// ---------------------------------------------------------------------------

export type NewMember = {
  role: Role;
  name: string;
  email: string;
  day?: string;
  grade?: string;
  oneOnOne?: string;
};

export function addMember(member: NewMember): Promise<{ ok: true; name: string } | { ok: false; message: string }> {
  return exclusive(async () => {
    const store = getStore();
    const date = today();
    const grids = await store.read([TUTOR_TAB, STUDENT_TAB]);
    if (member.role === "tutor") {
      const layout = parseLayout(grids[TUTOR_TAB], date);
      const section = layout.sections.find((s) => s.day === member.day);
      if (!section) return { ok: false, message: "Choose which day this tutor is assigned to." };
      const dup = layout.tutors.find(
        (t) =>
          t.day === section.day &&
          ((member.email && t.email === member.email) || t.aliases.some((a) => sameName(a, member.name))),
      );
      if (dup) return { ok: false, message: `${dup.name} is already on the ${dup.day} list.` };
      await addTutorRow(layout, grids[TUTOR_TAB], { ...member, day: section.day }, -1);
    } else {
      const grid = grids[STUDENT_TAB];
      const dup = grid.find(
        (r, i) =>
          i > 0 &&
          ((member.email && normEmail(cell(r, S_EMAIL)) === member.email) || sameName(cell(r, S_NAME), member.name)),
      );
      if (dup) return { ok: false, message: `${cell(dup, S_NAME)} is already on the student list.` };
      const row = await store.appendRow(STUDENT_TAB, [member.name, member.email, date, ""]);
      await store.writeCells(STUDENT_TAB, [{ row, col: 3, value: studentFormula(row), formula: true }]);
    }
    return { ok: true, name: member.name };
  });
}

// ---------------------------------------------------------------------------
// Editing the sheet from the dashboard
// ---------------------------------------------------------------------------

export const TUTOR_MARKS = ["P", "A", "N", ".", "N/A", ""] as const;
export const STUDENT_MARKS = ["Present", "Excused", ""] as const;

type EditResult = { ok: true } | { ok: false; message: string };
const STALE_EDIT: EditResult = { ok: false, message: "The sheet changed since this page loaded. Refresh and try again." };

/** Set one attendance cell. `session` is a week label (tutors) or a date (students). */
export function editAttendance(input: {
  role: Role;
  row: number;
  name: string;
  session: string;
  value: string;
}): Promise<EditResult> {
  return exclusive(async () => {
    const store = getStore();
    if (input.role === "tutor") {
      if (!(TUTOR_MARKS as readonly string[]).includes(input.value)) return { ok: false, message: "Use P, A, N, . or N/A." };
      const layout = parseLayout((await store.read([TUTOR_TAB]))[TUTOR_TAB], today());
      const tutor = layout.tutors.find((t) => t.row === input.row);
      if (!tutor || tutor.name !== input.name) return STALE_EDIT;
      const week = layout.weeks.find((w) => w.label === input.session);
      if (!week) return STALE_EDIT;
      await store.writeCells(TUTOR_TAB, [{ row: tutor.row, col: week.col, value: input.value }]);
      return { ok: true };
    }
    if (!(STUDENT_MARKS as readonly string[]).includes(input.value)) return { ok: false, message: "Use Present or Excused." };
    const grid = (await store.read([STUDENT_TAB]))[STUDENT_TAB];
    if (input.row < 1 || cell(grid[input.row], S_NAME) !== input.name) return STALE_EDIT;
    const col = (grid[0] ?? []).findIndex((h, i) => i >= S_FIRST_DATE && h.trim() === input.session);
    if (col === -1) return STALE_EDIT;
    await store.writeCells(STUDENT_TAB, [{ row: input.row, col, value: input.value }]);
    return { ok: true };
  });
}

/** Set a tutor's Extra Hours cell. */
export function setExtraHours(input: { row: number; name: string; hours: number }): Promise<EditResult> {
  return exclusive(async () => {
    if (!Number.isFinite(input.hours) || input.hours < 0 || input.hours > 200)
      return { ok: false, message: "Enter a number of hours between 0 and 200." };
    const store = getStore();
    const layout = parseLayout((await store.read([TUTOR_TAB]))[TUTOR_TAB], today());
    if (layout.cols.extra < 0) return { ok: false, message: 'The tutor log has no "Extra Hours" column.' };
    const tutor = layout.tutors.find((t) => t.row === input.row);
    if (!tutor || tutor.name !== input.name) return STALE_EDIT;
    const hours = Math.round(input.hours * 4) / 4;
    await store.writeCells(TUTOR_TAB, [{ row: tutor.row, col: layout.cols.extra, value: hours === 0 ? "" : hours }]);
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// End of week: mark tutors who never signed in as absent
// ---------------------------------------------------------------------------

/** The most recently finished week that still needs closing, if any. */
function weekToClose(grids: Record<string, Grid>, date: string) {
  const layout = parseLayout(grids[TUTOR_TAB], date);
  // If two columns cover the same week, the first one is the one sign-ins use.
  const ended = layout.weeks
    // A week is over once its Friday has passed (week columns start on Monday).
    .filter((w) => addDays(w.start, 4) < date && layout.weeks.find((x) => x.start === w.start) === w)
    .sort((a, b) => a.start.localeCompare(b.start));
  const week = ended[ended.length - 1];
  if (!week) return null;
  if (grids[CLOSED_TAB].some((r, i) => i > 0 && cell(r, 0) === week.label)) return null;
  // Only weeks the app was actually used in — never rewrite older, hand-kept weeks.
  const used = grids[LOG_TAB].some(
    (r) => cell(r, 4) === "Tutor" && cell(r, 1) >= week.start && cell(r, 1) <= addDays(week.start, 6),
  );
  return used ? { layout, week } : null;
}

/**
 * Fill blank cells in the week that just ended with "A". A day's section is
 * skipped when nobody in it was present (no session that week, e.g. a holiday).
 * Earlier weeks are never touched.
 */
export function closeFinishedWeek(): Promise<{ week: string; marked: number } | null> {
  return exclusive(async () => {
    const store = getStore();
    const date = today();
    const pending = weekToClose(await store.read([TUTOR_TAB, LOG_TAB, CLOSED_TAB]), date);
    if (!pending) return null;
    const { layout, week } = pending;
    const wi = layout.weeks.indexOf(week);
    const writes: CellWrite[] = [];
    for (const section of layout.sections) {
      const tutors = layout.tutors.filter((t) => t.day === section.day);
      if (!tutors.some((t) => t.marks[wi] === "P")) continue;
      for (const t of tutors) {
        // Someone whose first mark is in a later week joined after this one: leave it blank.
        const first = t.marks.findIndex((m) => m !== "");
        const joinedLater = first !== -1 && layout.weeks[first].start > week.start;
        if (t.marks[wi] === "" && !joinedLater) writes.push({ row: t.row, col: week.col, value: "A" });
      }
    }
    await store.writeCells(TUTOR_TAB, writes);
    await store.appendRow(CLOSED_TAB, [week.label, timestamp(), String(writes.length)]);
    return { week: week.label, marked: writes.length };
  });
}

// ---------------------------------------------------------------------------
// Dashboard data
// ---------------------------------------------------------------------------

/** P present, A absent, N notified/excused absence, "" nothing recorded. */
export type Mark = "P" | "A" | "N" | "";
export type PersonStatus = "reliable" | "inconsistent" | "at-risk" | "new";

export type Person = {
  /** Row in the spreadsheet (0-based), used when editing from the dashboard. */
  row: number;
  name: string;
  email: string;
  /** Assigned day (tutors only). */
  day: string;
  grade: string;
  oneOnOne: string;
  attended: number;
  /** Sessions that count: present + absent without notice. */
  expected: number;
  rate: number | null;
  hours: number;
  extraHours: number;
  lastAttended: string;
  /** Consecutive most-recent sessions missed without notice. */
  missedStreak: number;
  status: PersonStatus;
  marks: Mark[];
  /** Cell values as written in the sheet, one per session (e.g. "P", "N/A", "Present"). */
  raw: string[];
};

export type Roster = { sessions: string[]; people: Person[] };

function summarize(marks: Mark[], sessions: string[]) {
  let attended = 0;
  let absent = 0;
  let missedStreak = 0;
  let lastAttended = "";
  marks.forEach((m, i) => {
    if (m === "P") {
      attended++;
      missedStreak = 0;
      lastAttended = sessions[i];
    } else if (m === "A") {
      absent++;
      missedStreak++;
    }
  });
  const expected = attended + absent;
  const rate = expected > 0 ? attended / expected : null;
  let status: PersonStatus = "reliable";
  if (expected < 2 || rate === null) status = "new";
  else if (missedStreak >= 2 || rate < 0.6) status = "at-risk";
  else if (rate < 0.8) status = "inconsistent";
  return { attended, expected, rate, missedStreak, lastAttended, status };
}

function tutorRoster(
  grid: Grid,
  date: string,
): Roster & { days: string[]; currentWeek: string; canEditExtra: boolean } {
  const layout = parseLayout(grid, date);
  // Leave out weeks that haven't started yet.
  const shown = layout.weeks.map((w, i) => ({ w, i })).filter(({ w }) => w.start <= date);
  const sessions = shown.map(({ w }) => w.label);
  const people = layout.tutors.map((t): Person => {
    const marks = shown.map(({ i }): Mark => {
      const m = t.marks[i];
      return m === "P" || m === "A" || m === "N" ? m : "";
    });
    const s = summarize(marks, sessions);
    return {
      row: t.row,
      raw: shown.map(({ i }) => t.marks[i]),
      name: t.name,
      email: t.email,
      day: t.day,
      grade: t.grade,
      oneOnOne: t.oneOnOne,
      extraHours: t.extra,
      hours: s.attended * HOURS_PER_SESSION + t.extra,
      marks,
      ...s,
    };
  });
  const wi = weekIndexFor(layout, date);
  return {
    sessions,
    people,
    days: layout.sections.map((s) => s.day),
    currentWeek: wi >= 0 ? layout.weeks[wi].label : "",
    canEditExtra: layout.cols.extra >= 0,
  };
}

function studentRoster(grid: Grid, date: string): Roster {
  const header = grid[0] ?? [];
  const cols = header
    .map((h, i) => ({ date: h.trim(), i }))
    .filter((c) => c.i >= S_FIRST_DATE && DATE_RE.test(c.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  const sessions = cols.map((c) => c.date);
  const people: Person[] = [];
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    const name = cell(row, S_NAME);
    if (!name) continue;
    const joined = DATE_RE.test(cell(row, S_JOINED)) ? cell(row, S_JOINED) : "";
    const marks = cols.map((c): Mark => {
      const v = cell(row, c.i);
      if (isPresent(v)) return "P";
      if (isExcused(v)) return "N";
      // Blank counts as absent once they've joined and the day is over.
      return (joined && c.date < joined) || c.date === date ? "" : "A";
    });
    people.push({
      row: r,
      raw: cols.map((c) => cell(row, c.i)),
      name,
      email: cell(row, S_EMAIL),
      day: "",
      grade: "",
      oneOnOne: "",
      extraHours: 0,
      hours: 0,
      marks,
      ...summarize(marks, sessions),
    });
  }
  return { sessions, people };
}

export type Overview = {
  date: string;
  weekday: string;
  code: string;
  hoursPerSession: number;
  /** Day sections in the tutor log, e.g. ["Tuesday", "Thursday"]. */
  days: string[];
  /** Label of this week's column, or "" if it hasn't been added yet. */
  currentWeek: string;
  /** The tutor log has an Extra Hours column. */
  canEditExtra: boolean;
  today: { time: string; name: string; email: string; role: string; note: string }[];
  tutors: Roster;
  students: Roster;
};

const OVERVIEW_TABS = ["Codes", TUTOR_TAB, STUDENT_TAB, LOG_TAB, CLOSED_TAB];

export async function getOverview(): Promise<Overview> {
  const date = today();
  let grids = await getStore().read(OVERVIEW_TABS);
  // Catch up on the weekly close in case the scheduled job didn't run.
  if (weekToClose(grids, date)) {
    await closeFinishedWeek();
    grids = await getStore().read(OVERVIEW_TABS);
  }
  const code = codeFor(grids.Codes, date) ?? (await generateCode());
  const { days, currentWeek, canEditExtra, ...tutors } = tutorRoster(grids[TUTOR_TAB], date);
  return {
    date,
    weekday: weekdayOf(date),
    code,
    hoursPerSession: HOURS_PER_SESSION,
    days,
    currentWeek,
    canEditExtra,
    today: grids[LOG_TAB]
      .slice(1)
      .filter((r) => cell(r, 1) === date)
      .map((r) => ({
        time: cell(r, 0).split(" ")[1] ?? "",
        name: cell(r, 2),
        email: cell(r, 3),
        role: cell(r, 4),
        note: cell(r, 5),
      }))
      .reverse(),
    tutors,
    students: studentRoster(grids[STUDENT_TAB], date),
  };
}

export async function exportCsv(role: Role): Promise<string> {
  const date = today();
  const tab = role === "tutor" ? TUTOR_TAB : STUDENT_TAB;
  const grid = (await getStore().read([tab]))[tab];
  const roster = role === "tutor" ? tutorRoster(grid, date) : studentRoster(grid, date);
  const pct = (p: Person) => (p.rate === null ? "" : String(Math.round(p.rate * 100)));
  const head =
    role === "tutor"
      ? ["Name", "Day", "Email", "Grade", "1 on 1", "Hours", "Extra Hours", "Attendance %", ...roster.sessions]
      : ["Name", "Email", "Sessions Attended", "Attendance %", ...roster.sessions];
  const lines = [head];
  for (const p of roster.people) {
    lines.push(
      role === "tutor"
        ? [p.name, p.day, p.email, p.grade, p.oneOnOne, String(p.hours), String(p.extraHours), pct(p), ...p.marks]
        : [p.name, p.email, String(p.attended), pct(p), ...p.marks],
    );
  }
  const esc = (v: string) => {
    // Neutralise spreadsheet formulas in user-typed text.
    const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return lines.map((l) => l.map(esc).join(",")).join("\r\n");
}

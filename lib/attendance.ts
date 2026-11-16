import { randomInt } from "node:crypto";
import { HOURS_PER_SESSION, timestamp, today } from "./config";
import { colLetter, getStore, type Grid } from "./store";

export type Role = "tutor" | "student";

const ROLES: Record<Role, { tab: string; firstDateCol: number }> = {
  tutor: { tab: "Tutors", firstDateCol: 5 },
  student: { tab: "Students", firstDateCol: 4 },
};
const NAME = 0;
const EMAIL = 1;
const JOINED = 2;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRESENT = "Present";

const cell = (row: string[] | undefined, i: number) => (row?.[i] ?? "").trim();
const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const normEmail = (s: string) => s.trim().toLowerCase();
const isPresent = (v: string) => v.trim().toLowerCase() === "present";
const isExcused = (v: string) => v.trim().toLowerCase().startsWith("exc");

// ---------------------------------------------------------------------------
// Daily code
// ---------------------------------------------------------------------------

// No 0/O, 1/I/L — easy to read off a whiteboard.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomCode(): string {
  let s = "";
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

function codeFor(codes: Grid, date: string): string | null {
  for (let i = codes.length - 1; i >= 1; i--) {
    if (cell(codes[i], 0) === date && cell(codes[i], 1)) return cell(codes[i], 1);
  }
  return null;
}

/** Create a fresh code for today (replacing any earlier one). */
export async function generateCode(): Promise<string> {
  const code = randomCode();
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
  /** The person confirmed they are the suggested roster entry. */
  confirmed?: boolean;
  /** The person said the suggested roster entry is not them. */
  forceNew?: boolean;
  /** Free-text note for the log (e.g. "Added by admin"). */
  note?: string;
};

export type SignInResult =
  | { status: "ok" | "already"; name: string; role: Role; isNew: boolean; sessions: number; hours: number }
  | { status: "confirm"; suggestion: string; reason: "similar" | "email-differs" }
  | { status: "error"; message: string };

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

export function validatePerson(
  input: { name?: unknown; email?: unknown; role?: unknown },
  opts: { tutorEmailRequired?: boolean } = {},
):
  | { ok: true; name: string; email: string; role: Role }
  | { ok: false; message: string } {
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

/** Check the whiteboard code, then sign the person in. */
export async function signInWithCode(code: string, input: SignInInput): Promise<SignInResult> {
  const grids = await getStore().read(["Codes", "Tutors", "Students"]);
  const expected = codeFor(grids.Codes, today());
  if (!expected) return { status: "error", message: "Sign-in isn't open yet today. Ask your coordinator." };
  if (normalizeCode(code) !== expected)
    return { status: "error", message: "That code isn't right. Check the whiteboard and try again." };
  return signIn(input, grids);
}

export async function signIn(input: SignInInput, preloaded?: Record<string, Grid>): Promise<SignInResult> {
  const store = getStore();
  const date = today();
  const grids = preloaded ?? (await store.read(["Tutors", "Students"]));
  const { tab, firstDateCol } = ROLES[input.role];
  const grid = grids[tab];
  const wantName = normName(input.name);
  const wantEmail = normEmail(input.email);

  // --- Find the person on the roster -------------------------------------
  let rowIndex = -1;
  if (wantEmail) {
    rowIndex = grid.findIndex((r, i) => i > 0 && normEmail(cell(r, EMAIL)) === wantEmail);
  }
  if (rowIndex === -1) {
    const sameName = grid
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => i > 0 && normName(cell(r, NAME)) === wantName);
    const compatible = sameName.find(
      ({ r }) => !wantEmail || !cell(r, EMAIL) || normEmail(cell(r, EMAIL)) === wantEmail,
    );
    if (compatible) {
      rowIndex = compatible.i;
    } else if (sameName.length > 0) {
      // Same name on the roster but under a different email.
      if (input.confirmed) rowIndex = sameName[0].i;
      else if (!input.forceNew)
        return { status: "confirm", suggestion: cell(sameName[0].r, NAME), reason: "email-differs" };
    } else if (!input.forceNew && wantName.length >= 5) {
      // Probably a typo of an existing name?
      let best: { name: string; d: number } | null = null;
      for (let i = 1; i < grid.length; i++) {
        const candidate = cell(grid[i], NAME);
        if (!candidate) continue;
        const d = levenshtein(wantName, normName(candidate));
        if (d <= 2 && (!best || d < best.d)) best = { name: candidate, d };
      }
      if (best) return { status: "confirm", suggestion: best.name, reason: "similar" };
    }
  }

  // --- Make sure today's column exists in both roster tabs ----------------
  let dateCol = -1;
  for (const role of Object.keys(ROLES) as Role[]) {
    const r = ROLES[role];
    const header = grids[r.tab][0] ?? [];
    let col = header.findIndex((h, i) => i >= r.firstDateCol && h.trim() === date);
    if (col === -1) {
      col = Math.max(header.length, r.firstDateCol);
      await store.writeCells(r.tab, [{ row: 0, col, value: date }]);
    }
    if (role === input.role) dateCol = col;
  }

  // --- Mark present --------------------------------------------------------
  const summaryFormulas = (row: number) => {
    const range = `${colLetter(firstDateCol)}${row + 1}:${row + 1}`;
    const count = `COUNTIF(${range},"${PRESENT}")`;
    return input.role === "tutor"
      ? [
          { row, col: 3, value: `=${count}*${HOURS_PER_SESSION}`, formula: true },
          { row, col: 4, value: `=${count}`, formula: true },
        ]
      : [{ row, col: 3, value: `=${count}`, formula: true }];
  };

  let isNew = false;
  let already = false;
  let displayName = input.name;
  let rowValues: string[];

  if (rowIndex === -1) {
    // New person: add a row, present today, nothing recorded for earlier days.
    isNew = true;
    rowValues = Array(dateCol + 1).fill("");
    rowValues[NAME] = input.name;
    rowValues[EMAIL] = wantEmail;
    rowValues[JOINED] = date;
    rowValues[dateCol] = PRESENT;
    const newRow = await store.appendRow(tab, rowValues);
    await store.writeCells(tab, summaryFormulas(newRow));
  } else {
    rowValues = [...grid[rowIndex]];
    displayName = cell(rowValues, NAME) || input.name;
    already = isPresent(cell(rowValues, dateCol));
    const writes: { row: number; col: number; value: string; formula?: boolean }[] = [];
    if (!already) writes.push({ row: rowIndex, col: dateCol, value: PRESENT });
    if (wantEmail && !cell(rowValues, EMAIL)) writes.push({ row: rowIndex, col: EMAIL, value: wantEmail });
    // Rows pasted in by hand may not have the summary formulas yet.
    for (const f of summaryFormulas(rowIndex)) if (!cell(rowValues, f.col)) writes.push(f);
    await store.writeCells(tab, writes);
    while (rowValues.length <= dateCol) rowValues.push("");
    rowValues[dateCol] = PRESENT;
  }

  if (!already) {
    const note = [isNew ? "New — added to roster" : "", input.note ?? ""].filter(Boolean).join("; ");
    await store.appendRow("Sign-in Log", [
      timestamp(),
      date,
      displayName,
      cell(rowValues, EMAIL) || wantEmail,
      input.role === "tutor" ? "Tutor" : "Student",
      note,
    ]);
  }

  const sessions = rowValues.filter((v, i) => i >= firstDateCol && isPresent(v)).length;
  return {
    status: already ? "already" : "ok",
    name: displayName,
    role: input.role,
    isNew,
    sessions,
    hours: input.role === "tutor" ? sessions * HOURS_PER_SESSION : 0,
  };
}

// ---------------------------------------------------------------------------
// Dashboard data
// ---------------------------------------------------------------------------

export type Mark = "P" | "E" | "";
export type PersonStatus = "reliable" | "inconsistent" | "at-risk" | "new";

export type Person = {
  name: string;
  email: string;
  joined: string;
  attended: number;
  /** Sessions held since they joined (excused ones excluded). */
  expected: number;
  rate: number | null;
  hours: number;
  lastAttended: string;
  /** Consecutive most-recent sessions missed. */
  missedStreak: number;
  status: PersonStatus;
  marks: Mark[];
};

export type Roster = { sessions: string[]; people: Person[] };

function buildRoster(grid: Grid, role: Role, date: string): Roster {
  const { firstDateCol } = ROLES[role];
  const header = grid[0] ?? [];
  const cols = header
    .map((h, i) => ({ date: h.trim(), i }))
    .filter((c) => c.i >= firstDateCol && DATE_RE.test(c.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const people: Person[] = [];
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    const name = cell(row, NAME);
    if (!name) continue;
    const joined = DATE_RE.test(cell(row, JOINED)) ? cell(row, JOINED) : "";
    const marks: Mark[] = cols.map((c) => {
      const v = cell(row, c.i);
      return isPresent(v) ? "P" : isExcused(v) ? "E" : "";
    });

    let attended = 0;
    let expected = 0;
    let lastAttended = "";
    let missedStreak = 0;
    cols.forEach((c, k) => {
      if (marks[k] === "P") {
        attended++;
        expected++;
        lastAttended = c.date;
        missedStreak = 0;
        return;
      }
      if (marks[k] === "E") return; // excused: doesn't count either way
      if (joined && c.date < joined) return; // before they joined
      if (c.date === date) return; // today's session is still open
      expected++;
      missedStreak++;
    });

    const rate = expected > 0 ? attended / expected : null;
    let status: PersonStatus = "reliable";
    if (expected < 2 || rate === null) status = "new";
    else if (missedStreak >= 2 || rate < 0.6) status = "at-risk";
    else if (rate < 0.8) status = "inconsistent";

    people.push({
      name,
      email: cell(row, EMAIL),
      joined,
      attended,
      expected,
      rate,
      hours: role === "tutor" ? attended * HOURS_PER_SESSION : 0,
      lastAttended,
      missedStreak,
      status,
      marks,
    });
  }
  return { sessions: cols.map((c) => c.date), people };
}

export type Overview = {
  date: string;
  code: string;
  hoursPerSession: number;
  today: { time: string; name: string; email: string; role: string; note: string }[];
  tutors: Roster;
  students: Roster;
};

export async function getOverview(): Promise<Overview> {
  const date = today();
  const grids = await getStore().read(["Codes", "Tutors", "Students", "Sign-in Log"]);
  const code = codeFor(grids.Codes, date) ?? (await generateCode());
  const todayRows = grids["Sign-in Log"]
    .slice(1)
    .filter((r) => cell(r, 1) === date)
    .map((r) => ({
      time: cell(r, 0).split(" ")[1] ?? "",
      name: cell(r, 2),
      email: cell(r, 3),
      role: cell(r, 4),
      note: cell(r, 5),
    }))
    .reverse();
  return {
    date,
    code,
    hoursPerSession: HOURS_PER_SESSION,
    today: todayRows,
    tutors: buildRoster(grids.Tutors, "tutor", date),
    students: buildRoster(grids.Students, "student", date),
  };
}

export async function exportCsv(role: Role): Promise<string> {
  const grids = await getStore().read([ROLES[role].tab]);
  const roster = buildRoster(grids[ROLES[role].tab], role, today());
  const head = ["Name", "Email", "Joined", "Sessions Attended", "Sessions Expected", "Attendance %"];
  if (role === "tutor") head.push("Volunteer Hours");
  head.push(...roster.sessions);
  const lines = [head];
  for (const p of roster.people) {
    const line = [
      p.name,
      p.email,
      p.joined,
      String(p.attended),
      String(p.expected),
      p.rate === null ? "" : String(Math.round(p.rate * 100)),
    ];
    if (role === "tutor") line.push(String(p.hours));
    line.push(...p.marks.map((m) => (m === "P" ? "Present" : m === "E" ? "Excused" : "")));
    lines.push(line);
  }
  const esc = (v: string) => {
    // Neutralise spreadsheet formulas in user-typed text.
    const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return lines.map((l) => l.map(esc).join(",")).join("\r\n");
}

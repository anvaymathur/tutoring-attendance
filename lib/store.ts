/**
 * Spreadsheet storage. The Google Sheet is the single source of truth:
 * every tab is read and written as a grid of strings.
 *
 * When Google credentials are not configured (local development), a JSON
 * file in .data/ stands in for the spreadsheet with the same grid model.
 */
import fs from "node:fs";
import path from "node:path";
import { googleConfigured, STUDENT_LOG_TAB, TUTOR_TAB } from "./config";
import { google, GoogleApiError, SHEETS } from "./google";
import { getActiveSheetId } from "./sheetconfig";

export type Grid = string[][];
/** Numbers are stored as numbers, so sheet formulas and rules can use them. */
export type CellWrite = { row: number; col: number; value: string | number; formula?: boolean };

export interface Store {
  /** Read several tabs in one round trip. Missing tabs are created with their headers. */
  read(tabs: string[]): Promise<Record<string, Grid>>;
  /** Read one tab with formulas shown as text instead of their results. */
  readFormulas(tab: string): Promise<Grid>;
  /** Write single cells (0-based row/col). `formula` cells are parsed by the sheet. */
  writeCells(tab: string, cells: CellWrite[]): Promise<void>;
  /** Append a row after the last row of the tab; returns its 0-based row index. */
  appendRow(tab: string, values: string[]): Promise<number>;
  /** Insert one empty row so that it becomes row `index` (0-based), styled like the row above (or below). */
  insertRow(tab: string, index: number, likeRowAbove?: boolean): Promise<void>;
  /** Insert one empty column so that it becomes column `index` (0-based). */
  insertColumn(tab: string, index: number): Promise<void>;
  /** Style a new day in the Student Log (Google Sheets only). `weekStart` is the week's first day column. */
  formatStudentDay?(col: number, weekStart: number): Promise<void>;
}

/** Thrown when Google is set up but no spreadsheet has been chosen yet. */
export class NoSheetError extends Error {
  constructor() {
    super("No Google Sheet is connected yet.");
  }
}

/** Tabs the app creates for itself, with the rows they start with. */
export const TAB_TEMPLATES: Record<string, Grid> = {
  // Only used when the spreadsheet has no tutor log yet; normally this is your own tab.
  [TUTOR_TAB]: [
    ["Hours", "Day of the Week and Assigned Tutors", "Email", "Tutoring Grade", "1 on 1 Tutoring", "Extra Hours"],
    ["Tuesday"],
    ["Thursday"],
  ],
  // Filled in day by day; see studentlog.ts.
  [STUDENT_LOG_TAB]: [[]],
  "Sign-in Log": [["Timestamp", "Date", "Name", "Email", "Role", "Note"]],
  Codes: [["Date", "Code", "Created"]],
  "Closed Weeks": [["Week", "Closed At", "Marked Absent"]],
};

/** The app's own tabs (everything except the tutor log). */
export const APP_TABS = Object.keys(TAB_TEMPLATES).filter((t) => t !== TUTOR_TAB);

const template = (tab: string): Grid => (TAB_TEMPLATES[tab] ?? [[]]).map((r) => [...r]);

/** 0-based column index -> A1 column letters (0 -> A, 26 -> AA). */
export function colLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

// ---------------------------------------------------------------------------
// Google Sheets
// ---------------------------------------------------------------------------

type SheetMeta = {
  sheets: {
    properties: {
      title: string;
      sheetId: number;
      gridProperties: { columnCount: number; rowCount: number };
    };
  }[];
};

/** Header style for the app's own tabs: bold on grey, frozen. */
export function appTabHeaderRequests(sheetId: number, columns: number) {
  return [
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: columns },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.937, green: 0.937, blue: 0.937 },
            textFormat: { bold: true },
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat.bold)",
      },
    },
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
  ];
}

/** The Student Log keeps its four header rows (week, day, count, Name/Email) in view. */
function studentLogFreeze(sheetId: number) {
  return {
    updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount: 4 } },
      fields: "gridProperties.frozenRowCount",
    },
  };
}

export class GoogleStore implements Store {
  private ensured = new Map<string, Promise<void>>();

  /** With no `fixedId`, uses whichever spreadsheet is currently connected. */
  constructor(private fixedId?: string) {}

  private async base(): Promise<string> {
    const id = this.fixedId ?? (await getActiveSheetId());
    if (!id) throw new NoSheetError();
    await this.ensureTabs(id);
    return `${SHEETS}/${id}`;
  }

  private range(tab: string, a1?: string): string {
    return encodeURIComponent(a1 ? `${quoteTab(tab)}!${a1}` : quoteTab(tab));
  }

  private meta(base: string) {
    return google<SheetMeta>("GET", `${base}?fields=sheets.properties(title,sheetId,gridProperties)`);
  }

  private async sheet(base: string, tab: string) {
    const found = (await this.meta(base)).sheets.find((s) => s.properties.title === tab);
    if (!found) throw new Error(`Spreadsheet has no tab named "${tab}"`);
    return found.properties;
  }

  /** Create any missing tabs with their starting rows (once per spreadsheet per server instance). */
  private ensureTabs(id: string): Promise<void> {
    let pending = this.ensured.get(id);
    if (!pending) {
      const base = `${SHEETS}/${id}`;
      pending = (async () => {
        const meta = await this.meta(base);
        const existing = new Set(meta.sheets.map((s) => s.properties.title));
        const missing = Object.keys(TAB_TEMPLATES).filter((t) => !existing.has(t));
        if (missing.length === 0) return;
        const added = await google<{ replies: { addSheet: { properties: { sheetId: number; title: string } } }[] }>(
          "POST",
          `${base}:batchUpdate`,
          { requests: missing.map((title) => ({ addSheet: { properties: { title } } })) },
        );
        const withRows = missing.filter((t) => template(t)[0].length > 0);
        if (withRows.length)
          await google("POST", `${base}/values:batchUpdate`, {
            valueInputOption: "RAW",
            data: withRows.map((title) => ({ range: `${quoteTab(title)}!A1`, values: template(title) })),
          });
        const styling = added.replies
          .map((r) => r.addSheet.properties)
          .filter((p) => p.title !== TUTOR_TAB)
          .flatMap((p) =>
            p.title === STUDENT_LOG_TAB
              ? [studentLogFreeze(p.sheetId)]
              : appTabHeaderRequests(p.sheetId, TAB_TEMPLATES[p.title][0].length),
          );
        if (styling.length) await google("POST", `${base}:batchUpdate`, { requests: styling });
      })().catch((err) => {
        this.ensured.delete(id);
        throw err;
      });
      this.ensured.set(id, pending);
    }
    return pending;
  }

  async read(tabs: string[]): Promise<Record<string, Grid>> {
    try {
      return await this.readOnce(tabs);
    } catch (err) {
      // A tab was deleted or renamed since this server last checked: recreate the app's tabs and retry.
      if (err instanceof GoogleApiError && err.status === 400 && /parse range/i.test(err.message)) {
        this.ensured.clear();
        return this.readOnce(tabs);
      }
      throw err;
    }
  }

  private async readOnce(tabs: string[]): Promise<Record<string, Grid>> {
    const base = await this.base();
    const qs = tabs.map((t) => `ranges=${this.range(t)}`).join("&");
    const data = await google<{ valueRanges: { values?: Grid }[] }>("GET", `${base}/values:batchGet?${qs}`);
    const out: Record<string, Grid> = {};
    const blank: string[] = [];
    tabs.forEach((t, i) => {
      const values = (data.valueRanges[i].values || []).map((r) => r.map((c) => String(c)));
      if (values.length === 0 && template(t)[0].length > 0) blank.push(t);
      out[t] = values.length ? values : template(t);
    });
    // A tab that exists but is completely empty still needs its starting rows.
    if (blank.length > 0) {
      await google("POST", `${base}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data: blank.map((t) => ({ range: `${quoteTab(t)}!A1`, values: template(t) })),
      });
    }
    return out;
  }

  async readFormulas(tab: string): Promise<Grid> {
    const base = await this.base();
    const data = await google<{ values?: Grid }>(
      "GET",
      `${base}/values/${this.range(tab)}?valueRenderOption=FORMULA`,
    );
    return (data.values || []).map((r) => r.map((c) => String(c)));
  }

  /** New sheets have a fixed grid; grow it before writing past the last column. */
  private async ensureColumns(base: string, tab: string, needed: number) {
    const sheet = await this.sheet(base, tab);
    const have = sheet.gridProperties.columnCount;
    if (have >= needed) return;
    await google("POST", `${base}:batchUpdate`, {
      requests: [{ appendDimension: { sheetId: sheet.sheetId, dimension: "COLUMNS", length: needed - have + 20 } }],
    });
  }

  async writeCells(tab: string, cells: CellWrite[]): Promise<void> {
    if (cells.length === 0) return;
    const base = await this.base();
    const maxCol = Math.max(...cells.map((c) => c.col));
    if (maxCol >= 26) await this.ensureColumns(base, tab, maxCol + 1);
    for (const formula of [false, true]) {
      const group = cells.filter((c) => Boolean(c.formula) === formula);
      if (group.length === 0) continue;
      await google("POST", `${base}/values:batchUpdate`, {
        // RAW keeps text like 2026-11-15 exactly as written; formulas need USER_ENTERED.
        valueInputOption: formula ? "USER_ENTERED" : "RAW",
        data: group.map((c) => ({ range: `${quoteTab(tab)}!${colLetter(c.col)}${c.row + 1}`, values: [[c.value]] })),
      });
    }
  }

  async appendRow(tab: string, values: string[]): Promise<number> {
    const base = await this.base();
    if (values.length > 26) await this.ensureColumns(base, tab, values.length);
    const data = await google<{ updates: { updatedRange: string } }>(
      "POST",
      `${base}/values/${this.range(tab, "A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { values: [values] },
    );
    // updatedRange looks like 'Students'!A7:F7
    const m = /!\D+(\d+)/.exec(data.updates.updatedRange);
    if (!m) throw new Error(`Unexpected append range: ${data.updates.updatedRange}`);
    return Number(m[1]) - 1;
  }

  private async insert(tab: string, dimension: "ROWS" | "COLUMNS", index: number, fromBefore = true) {
    const base = await this.base();
    const sheet = await this.sheet(base, tab);
    await google("POST", `${base}:batchUpdate`, {
      requests: [
        {
          insertDimension: {
            range: { sheetId: sheet.sheetId, dimension, startIndex: index, endIndex: index + 1 },
            // Copy formatting and dropdowns from the neighbouring row/column.
            inheritFromBefore: index > 0 && fromBefore,
          },
        },
      ],
    });
  }

  insertRow(tab: string, index: number, likeRowAbove = true) {
    return this.insert(tab, "ROWS", index, likeRowAbove);
  }

  insertColumn(tab: string, index: number) {
    return this.insert(tab, "COLUMNS", index);
  }

  async formatStudentDay(col: number, weekStart: number): Promise<void> {
    const base = await this.base();
    const sheet = await this.sheet(base, STUDENT_LOG_TAB);
    if (sheet.gridProperties.columnCount < col + 2) {
      await google("POST", `${base}:batchUpdate`, {
        requests: [{ appendDimension: { sheetId: sheet.sheetId, dimension: "COLUMNS", length: col + 22 - sheet.gridProperties.columnCount } }],
      });
    }
    const sheetId = sheet.sheetId;
    const range = (r0: number, r1: number, c0: number, c1: number) => ({
      sheetId,
      startRowIndex: r0,
      endRowIndex: r1,
      startColumnIndex: c0,
      endColumnIndex: c1,
    });
    const fmt = (r: ReturnType<typeof range>, f: object, fields: string) => ({
      repeatCell: { range: r, cell: { userEnteredFormat: f }, fields: `userEnteredFormat(${fields})` },
    });
    const thin = { style: "SOLID", width: 1, color: { red: 0, green: 0, blue: 0 } };
    const medium = { style: "SOLID_MEDIUM", width: 2, color: { red: 0, green: 0, blue: 0 } };
    const week = range(0, 1, weekStart, col + 2);
    await google("POST", `${base}:batchUpdate`, {
      requests: [
        // The week label spans every day of that week so far.
        { unmergeCells: { range: week } },
        { mergeCells: { range: week, mergeType: "MERGE_ALL" } },
        fmt(week, { backgroundColor: { red: 0.851, green: 0.851, blue: 0.851 }, horizontalAlignment: "CENTER", textFormat: { bold: true } }, "backgroundColor,horizontalAlignment,textFormat.bold"),
        { mergeCells: { range: range(1, 2, col, col + 2), mergeType: "MERGE_ALL" } },
        fmt(range(1, 2, col, col + 2), { backgroundColor: { red: 0.937, green: 0.937, blue: 0.937 }, horizontalAlignment: "CENTER", textFormat: { bold: true } }, "backgroundColor,horizontalAlignment,textFormat.bold"),
        { mergeCells: { range: range(2, 3, col, col + 2), mergeType: "MERGE_ALL" } },
        fmt(range(2, 3, col, col + 2), { horizontalAlignment: "CENTER", textFormat: { italic: true, foregroundColor: { red: 0.4, green: 0.4, blue: 0.4 } } }, "horizontalAlignment,textFormat(italic,foregroundColor)"),
        fmt(range(3, 4, col, col + 2), { textFormat: { bold: true } }, "textFormat.bold"),
        { updateBorders: { range: range(0, 4, col, col + 2), top: thin, bottom: thin, innerHorizontal: thin } },
        // A heavier line between days.
        { updateBorders: { range: range(0, 500, col, col + 2), left: medium, right: medium } },
        { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: col, endIndex: col + 1 }, properties: { pixelSize: 160 }, fields: "pixelSize" } },
        { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: col + 1, endIndex: col + 2 }, properties: { pixelSize: 200 }, fields: "pixelSize" } },
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Local JSON file (development only)
// ---------------------------------------------------------------------------

class LocalStore implements Store {
  private file = path.join(process.cwd(), ".data", "sheets.json");

  private load(): Record<string, Grid> {
    let tabs: Record<string, Grid> = {};
    try {
      tabs = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      /* first run */
    }
    for (const tab of Object.keys(TAB_TEMPLATES)) {
      if (!tabs[tab]?.length) tabs[tab] = template(tab);
    }
    return tabs;
  }

  private save(tabs: Record<string, Grid>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(tabs, null, 1));
  }

  async read(tabs: string[]) {
    const all = this.load();
    return Object.fromEntries(tabs.map((t) => [t, all[t] ?? template(t)]));
  }

  async readFormulas(tab: string) {
    return this.load()[tab] ?? template(tab);
  }

  async writeCells(tab: string, cells: CellWrite[]) {
    const all = this.load();
    const grid = (all[tab] ??= template(tab));
    for (const c of cells) {
      while (grid.length <= c.row) grid.push([]);
      const row = grid[c.row];
      while (row.length <= c.col) row.push("");
      row[c.col] = String(c.value);
    }
    this.save(all);
  }

  async appendRow(tab: string, values: string[]) {
    const all = this.load();
    (all[tab] ??= template(tab)).push([...values]);
    this.save(all);
    return all[tab].length - 1;
  }

  async insertRow(tab: string, index: number) {
    const all = this.load();
    const grid = (all[tab] ??= template(tab));
    while (grid.length < index) grid.push([]);
    grid.splice(index, 0, []);
    // A real spreadsheet shifts formula references below the new row; mimic that.
    for (let r = index + 1; r < grid.length; r++) {
      grid[r] = grid[r].map((c) =>
        c.startsWith("=")
          ? c.replace(/([A-Z]{1,3})(\d+)/g, (m, col, n) => (Number(n) > index ? `${col}${Number(n) + 1}` : m))
          : c,
      );
    }
    this.save(all);
  }

  async insertColumn(tab: string, index: number) {
    const all = this.load();
    for (const row of (all[tab] ??= template(tab))) {
      if (row.length > index) row.splice(index, 0, "");
    }
    this.save(all);
  }
}

let store: Store | null = null;

export function getStore(): Store {
  if (!store) store = googleConfigured() ? new GoogleStore() : new LocalStore();
  return store;
}

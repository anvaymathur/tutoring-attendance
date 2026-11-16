/**
 * Spreadsheet storage. The Google Sheet is the single source of truth:
 * every tab is read and written as a grid of strings.
 *
 * When Google credentials are not configured (local development), a JSON
 * file in .data/ stands in for the spreadsheet with the same grid model.
 */
import fs from "node:fs";
import path from "node:path";
import { JWT } from "google-auth-library";
import { googleConfigured, TUTOR_TAB } from "./config";

export type Grid = string[][];
export type CellWrite = { row: number; col: number; value: string; formula?: boolean };

export interface Store {
  /** Read several tabs in one round trip. Missing tabs are created with their headers. */
  read(tabs: string[]): Promise<Record<string, Grid>>;
  /** Read one tab with formulas shown as text instead of their results. */
  readFormulas(tab: string): Promise<Grid>;
  /** Write single cells (0-based row/col). `formula` cells are parsed by the sheet. */
  writeCells(tab: string, cells: CellWrite[]): Promise<void>;
  /** Append a row after the last row of the tab; returns its 0-based row index. */
  appendRow(tab: string, values: string[]): Promise<number>;
  /** Insert one empty row so that it becomes row `index` (0-based). */
  insertRow(tab: string, index: number): Promise<void>;
  /** Insert one empty column so that it becomes column `index` (0-based). */
  insertColumn(tab: string, index: number): Promise<void>;
}

/** Tabs the app creates for itself, with the rows they start with. */
export const TAB_TEMPLATES: Record<string, Grid> = {
  // Only used when the spreadsheet has no tutor log yet; normally this is your own tab.
  [TUTOR_TAB]: [
    ["Hours", "Day of the Week and Assigned Tutors", "Email", "Tutoring Grade", "1 on 1 Tutoring", "Extra Hours"],
    ["Tuesday"],
    ["Thursday"],
  ],
  Students: [["Name", "Email", "Joined", "Sessions Attended"]],
  "Sign-in Log": [["Timestamp", "Date", "Name", "Email", "Role", "Note"]],
  Codes: [["Date", "Code", "Created"]],
  "Closed Weeks": [["Week", "Closed At", "Marked Absent"]],
};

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

class GoogleStore implements Store {
  private client: JWT;
  private base: string;
  private ensured: Promise<void> | null = null;

  constructor() {
    this.client = new JWT({
      email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      key: (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    this.base = `https://sheets.googleapis.com/v4/spreadsheets/${process.env.GOOGLE_SHEET_ID}`;
  }

  private async req<T>(method: string, url: string, data?: unknown): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await this.client.request<T>({ method, url, data });
        return res.data;
      } catch (err) {
        lastErr = err;
        const status =
          (err as { response?: { status?: number } }).response?.status ??
          (err as { status?: number }).status;
        // Retry rate limits and transient server errors with backoff.
        if (status === 429 || (status !== undefined && status >= 500)) {
          await new Promise((r) => setTimeout(r, 600 * 2 ** attempt + Math.random() * 300));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  private quoted(tab: string): string {
    return `'${tab.replace(/'/g, "''")}'`;
  }

  private range(tab: string, a1?: string): string {
    return encodeURIComponent(a1 ? `${this.quoted(tab)}!${a1}` : this.quoted(tab));
  }

  private meta() {
    return this.req<SheetMeta>("GET", `${this.base}?fields=sheets.properties(title,sheetId,gridProperties)`);
  }

  private async sheet(tab: string) {
    const found = (await this.meta()).sheets.find((s) => s.properties.title === tab);
    if (!found) throw new Error(`Spreadsheet has no tab named "${tab}"`);
    return found.properties;
  }

  /** Create any missing tabs with their starting rows (once per server instance). */
  private ensureTabs(): Promise<void> {
    if (!this.ensured) {
      this.ensured = (async () => {
        const meta = await this.meta();
        const existing = new Set(meta.sheets.map((s) => s.properties.title));
        const missing = Object.keys(TAB_TEMPLATES).filter((t) => !existing.has(t));
        if (missing.length === 0) return;
        await this.req("POST", `${this.base}:batchUpdate`, {
          requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
        });
        await this.req("POST", `${this.base}/values:batchUpdate`, {
          valueInputOption: "RAW",
          data: missing.map((title) => ({ range: `${this.quoted(title)}!A1`, values: template(title) })),
        });
      })().catch((err) => {
        this.ensured = null;
        throw err;
      });
    }
    return this.ensured;
  }

  async read(tabs: string[]): Promise<Record<string, Grid>> {
    await this.ensureTabs();
    const qs = tabs.map((t) => `ranges=${this.range(t)}`).join("&");
    const data = await this.req<{ valueRanges: { values?: Grid }[] }>(
      "GET",
      `${this.base}/values:batchGet?${qs}`,
    );
    const out: Record<string, Grid> = {};
    const blank: string[] = [];
    tabs.forEach((t, i) => {
      const values = (data.valueRanges[i].values || []).map((r) => r.map((c) => String(c)));
      if (values.length === 0) blank.push(t);
      out[t] = values.length ? values : template(t);
    });
    // A tab that exists but is completely empty still needs its starting rows.
    if (blank.length > 0) {
      await this.req("POST", `${this.base}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data: blank.map((t) => ({ range: `${this.quoted(t)}!A1`, values: template(t) })),
      });
    }
    return out;
  }

  async readFormulas(tab: string): Promise<Grid> {
    await this.ensureTabs();
    const data = await this.req<{ values?: Grid }>(
      "GET",
      `${this.base}/values/${this.range(tab)}?valueRenderOption=FORMULA`,
    );
    return (data.values || []).map((r) => r.map((c) => String(c)));
  }

  /** New sheets have a fixed grid; grow it before writing past the last column. */
  private async ensureColumns(tab: string, needed: number) {
    const sheet = await this.sheet(tab);
    const have = sheet.gridProperties.columnCount;
    if (have >= needed) return;
    await this.req("POST", `${this.base}:batchUpdate`, {
      requests: [
        { appendDimension: { sheetId: sheet.sheetId, dimension: "COLUMNS", length: needed - have + 20 } },
      ],
    });
  }

  async writeCells(tab: string, cells: CellWrite[]): Promise<void> {
    if (cells.length === 0) return;
    await this.ensureTabs();
    const maxCol = Math.max(...cells.map((c) => c.col));
    if (maxCol >= 26) await this.ensureColumns(tab, maxCol + 1);
    for (const formula of [false, true]) {
      const group = cells.filter((c) => Boolean(c.formula) === formula);
      if (group.length === 0) continue;
      await this.req("POST", `${this.base}/values:batchUpdate`, {
        // RAW keeps text like 2026-11-15 exactly as written; formulas need USER_ENTERED.
        valueInputOption: formula ? "USER_ENTERED" : "RAW",
        data: group.map((c) => ({
          range: `${this.quoted(tab)}!${colLetter(c.col)}${c.row + 1}`,
          values: [[c.value]],
        })),
      });
    }
  }

  async appendRow(tab: string, values: string[]): Promise<number> {
    await this.ensureTabs();
    if (values.length > 26) await this.ensureColumns(tab, values.length);
    const data = await this.req<{ updates: { updatedRange: string } }>(
      "POST",
      `${this.base}/values/${this.range(tab, "A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { values: [values] },
    );
    // updatedRange looks like 'Students'!A7:F7
    const m = /!\D+(\d+)/.exec(data.updates.updatedRange);
    if (!m) throw new Error(`Unexpected append range: ${data.updates.updatedRange}`);
    return Number(m[1]) - 1;
  }

  private async insert(tab: string, dimension: "ROWS" | "COLUMNS", index: number) {
    await this.ensureTabs();
    const sheet = await this.sheet(tab);
    await this.req("POST", `${this.base}:batchUpdate`, {
      requests: [
        {
          insertDimension: {
            range: { sheetId: sheet.sheetId, dimension, startIndex: index, endIndex: index + 1 },
            // Copy formatting and dropdowns from the neighbouring row/column.
            inheritFromBefore: index > 0,
          },
        },
      ],
    });
  }

  insertRow(tab: string, index: number) {
    return this.insert(tab, "ROWS", index);
  }

  insertColumn(tab: string, index: number) {
    return this.insert(tab, "COLUMNS", index);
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
      row[c.col] = c.value;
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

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
import { googleConfigured } from "./config";

export type Grid = string[][];

export interface Store {
  /** Read several tabs in one round trip. Missing tabs are created with their headers. */
  read(tabs: string[]): Promise<Record<string, Grid>>;
  /** Write single cells (0-based row/col). `formula` cells are parsed by the sheet. */
  writeCells(
    tab: string,
    cells: { row: number; col: number; value: string; formula?: boolean }[],
  ): Promise<void>;
  /** Append a row after the last row of the tab; returns its 0-based row index. */
  appendRow(tab: string, values: string[]): Promise<number>;
}

export const TAB_HEADERS: Record<string, string[]> = {
  Tutors: ["Name", "Email", "Joined", "Total Hours", "Sessions Attended"],
  Students: ["Name", "Email", "Joined", "Sessions Attended"],
  "Sign-in Log": ["Timestamp", "Date", "Name", "Email", "Role", "Note"],
  Codes: ["Date", "Code", "Created"],
};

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

  private range(tab: string, a1?: string): string {
    const quoted = `'${tab.replace(/'/g, "''")}'`;
    return encodeURIComponent(a1 ? `${quoted}!${a1}` : quoted);
  }

  private async meta() {
    return this.req<{
      sheets: {
        properties: {
          title: string;
          sheetId: number;
          gridProperties: { columnCount: number; rowCount: number };
        };
      }[];
    }>("GET", `${this.base}?fields=sheets.properties(title,sheetId,gridProperties)`);
  }

  /** Create any missing tabs and write their header rows (once per server instance). */
  private ensureTabs(): Promise<void> {
    if (!this.ensured) {
      this.ensured = (async () => {
        const meta = await this.meta();
        const existing = new Set(meta.sheets.map((s) => s.properties.title));
        const missing = Object.keys(TAB_HEADERS).filter((t) => !existing.has(t));
        if (missing.length === 0) return;
        await this.req("POST", `${this.base}:batchUpdate`, {
          requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
        });
        await this.req("POST", `${this.base}/values:batchUpdate`, {
          valueInputOption: "RAW",
          data: missing.map((title) => ({
            range: `'${title}'!A1`,
            values: [TAB_HEADERS[title]],
          })),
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
      out[t] = values.length ? values : [[...TAB_HEADERS[t]]];
    });
    // A tab that exists but is completely empty still needs its header row.
    if (blank.length > 0) {
      await this.req("POST", `${this.base}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data: blank.map((t) => ({ range: `${decodeURIComponent(this.range(t))}!A1`, values: [TAB_HEADERS[t]] })),
      });
    }
    return out;
  }

  /** New sheets have a fixed grid; grow it before writing past the last column. */
  private async ensureColumns(tab: string, needed: number) {
    const meta = await this.meta();
    const sheet = meta.sheets.find((s) => s.properties.title === tab);
    if (!sheet) return;
    const have = sheet.properties.gridProperties.columnCount;
    if (have >= needed) return;
    await this.req("POST", `${this.base}:batchUpdate`, {
      requests: [
        {
          appendDimension: {
            sheetId: sheet.properties.sheetId,
            dimension: "COLUMNS",
            length: needed - have + 20,
          },
        },
      ],
    });
  }

  async writeCells(
    tab: string,
    cells: { row: number; col: number; value: string; formula?: boolean }[],
  ): Promise<void> {
    if (cells.length === 0) return;
    await this.ensureTabs();
    const maxCol = Math.max(...cells.map((c) => c.col));
    if (maxCol >= 26) await this.ensureColumns(tab, maxCol + 1);
    const quoted = `'${tab.replace(/'/g, "''")}'`;
    for (const formula of [false, true]) {
      const group = cells.filter((c) => Boolean(c.formula) === formula);
      if (group.length === 0) continue;
      await this.req("POST", `${this.base}/values:batchUpdate`, {
        // RAW keeps dates like 2026-11-15 as plain text; formulas need USER_ENTERED.
        valueInputOption: formula ? "USER_ENTERED" : "RAW",
        data: group.map((c) => ({
          range: `${quoted}!${colLetter(c.col)}${c.row + 1}`,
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
    // updatedRange looks like 'Tutors'!A7:F7
    const m = /!\D+(\d+)/.exec(data.updates.updatedRange);
    if (!m) throw new Error(`Unexpected append range: ${data.updates.updatedRange}`);
    return Number(m[1]) - 1;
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
    for (const [tab, header] of Object.entries(TAB_HEADERS)) {
      if (!tabs[tab]?.length) tabs[tab] = [[...header]];
    }
    return tabs;
  }

  private save(tabs: Record<string, Grid>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(tabs, null, 1));
  }

  async read(tabs: string[]) {
    const all = this.load();
    return Object.fromEntries(tabs.map((t) => [t, all[t]]));
  }

  async writeCells(tab: string, cells: { row: number; col: number; value: string }[]) {
    const all = this.load();
    const grid = all[tab];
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
    all[tab].push([...values]);
    this.save(all);
    return all[tab].length - 1;
  }
}

let store: Store | null = null;

export function getStore(): Store {
  if (!store) store = googleConfigured() ? new GoogleStore() : new LocalStore();
  return store;
}

/**
 * Lay out a blank Google Sheet as a tutor hour log, matching the original
 * "Weekly Log": day sections, one column per week, P/A/N dropdowns, grade and
 * executive colours, a legend, and a "Past tutors" tab.
 */
import { addDays, TUTOR_TAB } from "./config";
import { google, SHEETS } from "./google";
import { APP_TABS, colLetter, GoogleStore, quoteTab } from "./store";
import { weekLabelFor } from "./weeklylog";

export type SetupTutor = { rawName: string; rawEmail: string; grade: string; oneOnOne: string; day: string };
export type SetupOptions = {
  /** Monday of the first week, YYYY-MM-DD. */
  firstMonday: string;
  weeks: number;
  /** Session days, in order, e.g. ["Tuesday", "Thursday"]. */
  days: string[];
  tutors: SetupTutor[];
};

type Rgb = { red: number; green: number; blue: number };
const rgb = (red: number, green: number, blue: number): Rgb => ({ red, green, blue });

// Colours taken from the original hour log.
const GREY = rgb(0.851, 0.851, 0.851);
const PINK = rgb(1, 0.486, 1);
const PRESENT = rgb(0.851, 0.918, 0.827);
const NOTIFIED = rgb(1, 0.949, 0.8);
const ABSENT = rgb(0.957, 0.8, 0.8);
const GRADES: [number, Rgb][] = [
  [9, rgb(0.788, 0.855, 0.973)],
  [10, rgb(0.643, 0.761, 0.957)],
  [11, rgb(0.427, 0.62, 0.922)],
  [12, rgb(0.235, 0.471, 0.847)],
];
const PURPLE = rgb(0.6, 0, 1);

const BLACK = rgb(0, 0, 0);
const thin = { style: "SOLID", width: 1, color: BLACK };
const medium = { style: "SOLID_MEDIUM", width: 2, color: BLACK };

const SPARE_ROWS_WITH_TUTORS = 5;
const SPARE_ROWS_EMPTY = 15;

type Meta = { sheets: { properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }[] };

export async function formatSheet(id: string, opts: SetupOptions): Promise<{ copied: number; skipped: number }> {
  const base = `${SHEETS}/${id}`;
  const weeks = Math.max(1, Math.min(40, Math.floor(opts.weeks)));
  const days = opts.days.filter(Boolean);
  if (days.length === 0) throw new Error("Choose at least one session day.");

  // --- Find or create the tutor log tab ---------------------------------------
  let meta = await google<Meta>("GET", `${base}?fields=sheets.properties(sheetId,title,gridProperties)`);
  let log = meta.sheets.find((s) => s.properties.title === TUTOR_TAB)?.properties;
  if (!log) {
    const onlyTab = meta.sheets.length === 1 ? meta.sheets[0].properties : null;
    const values = onlyTab
      ? await google<{ values?: string[][] }>("GET", `${base}/values/${encodeURIComponent(quoteTab(onlyTab.title))}`)
      : null;
    if (onlyTab && !values?.values?.length) {
      // A brand-new spreadsheet: rename its empty "Sheet1".
      await google("POST", `${base}:batchUpdate`, {
        requests: [{ updateSheetProperties: { properties: { sheetId: onlyTab.sheetId, title: TUTOR_TAB, index: 0 }, fields: "title,index" } }],
      });
    } else {
      await google("POST", `${base}:batchUpdate`, {
        requests: [{ addSheet: { properties: { title: TUTOR_TAB, index: 0 } } }],
      });
    }
    meta = await google<Meta>("GET", `${base}?fields=sheets.properties(sheetId,title,gridProperties)`);
    log = meta.sheets.find((s) => s.properties.title === TUTOR_TAB)!.properties;
  }
  const sheetId = log.sheetId;

  // --- Columns -------------------------------------------------------------------
  const FIRST_WEEK = 5; // A Hours, B Name, C Email, D Grade, E 1 on 1
  const lastWeek = FIRST_WEEK + weeks - 1;
  const extra = lastWeek + 1;
  const legend = extra + 2; // two columns wide
  const columns = legend + 2;

  // --- Rows ------------------------------------------------------------------------
  const kept = opts.tutors.filter((t) => days.includes(t.day));
  const header = [
    "Hours",
    "Day of the Week and Assigned Tutors",
    "Email",
    "Tutoring Grade",
    "1 on 1 Tutoring",
    ...Array.from({ length: weeks }, (_, i) => weekLabelFor(addDays(opts.firstMonday, i * 7))),
    "Extra Hours",
  ];
  const rows: (string | number)[][] = [header];
  const formulas: { row: number; value: string }[] = [];
  const sectionRows: number[] = [];
  const blocks: { start: number; end: number }[] = []; // tutor + spare rows per section (end exclusive)
  for (const day of days) {
    sectionRows.push(rows.length);
    rows.push([day, "", "", "", "", ...Array.from({ length: weeks }, (_, i) => i + 1)]);
    const start = rows.length;
    for (const t of kept.filter((k) => k.day === day)) {
      const r = rows.length;
      const grade = /^\d+$/.test(t.grade) ? Number(t.grade) : t.grade;
      rows.push(["", t.rawName, t.rawEmail, grade, t.oneOnOne]);
      formulas.push({ row: r, value: `=COUNTIF(E${r + 1}:${colLetter(lastWeek)}${r + 1},"P")+N(${colLetter(extra)}${r + 1})` });
    }
    const spare = rows.length > start ? SPARE_ROWS_WITH_TUTORS : SPARE_ROWS_EMPTY;
    for (let i = 0; i < spare; i++) rows.push([]);
    blocks.push({ start, end: rows.length });
  }
  const lastRow = rows.length; // exclusive

  // Legend beside the table, as in the original.
  const legendRows: [string, Rgb | null][] = [
    ["P - Present", PRESENT],
    ["N - Notified Absence", NOTIFIED],
    ["A - Absent (Without notification)", ABSENT],
    ["Executives", PINK],
    ...GRADES.map(([g, c]): [string, Rgb] => [`1-1 - Grade ${g} Tutors`, c]),
  ];
  const LEGEND_TOP = 2;
  const legendCells: { row: number; value: string }[] = [{ row: LEGEND_TOP, value: "LEGEND" }];
  legendRows.forEach(([text], i) => legendCells.push({ row: LEGEND_TOP + 2 + i, value: text }));
  const legendBottom = LEGEND_TOP + 2 + legendRows.length;

  // --- Grid size -------------------------------------------------------------------
  const needRows = Math.max(log.gridProperties.rowCount, lastRow + 50, legendBottom + 5);
  const needCols = Math.max(log.gridProperties.columnCount, columns + 2);
  await google("POST", `${base}:batchUpdate`, {
    requests: [
      {
        updateSheetProperties: {
          properties: {
            sheetId,
            gridProperties: { rowCount: needRows, columnCount: needCols, frozenRowCount: 1 },
            tabColorStyle: { rgbColor: PURPLE },
          },
          fields: "gridProperties(rowCount,columnCount,frozenRowCount),tabColorStyle",
        },
      },
    ],
  });

  // --- Values ------------------------------------------------------------------------
  await google("POST", `${base}/values:batchUpdate`, {
    valueInputOption: "RAW",
    data: [
      { range: `${quoteTab(TUTOR_TAB)}!A1`, values: rows },
      ...legendCells.map((c) => ({ range: `${quoteTab(TUTOR_TAB)}!${colLetter(legend)}${c.row + 1}`, values: [[c.value]] })),
    ],
  });
  if (formulas.length) {
    await google("POST", `${base}/values:batchUpdate`, {
      valueInputOption: "USER_ENTERED",
      data: formulas.map((f) => ({ range: `${quoteTab(TUTOR_TAB)}!A${f.row + 1}`, values: [[f.value]] })),
    });
  }

  // --- Formatting -----------------------------------------------------------------
  const range = (r0: number, r1: number, c0: number, c1: number) => ({
    sheetId,
    startRowIndex: r0,
    endRowIndex: r1,
    startColumnIndex: c0,
    endColumnIndex: c1,
  });
  const fmt = (r: ReturnType<typeof range>, userEnteredFormat: object, fields: string) => ({
    repeatCell: { range: r, cell: { userEnteredFormat }, fields: `userEnteredFormat(${fields})` },
  });
  const borders = (r: ReturnType<typeof range>, b: object) => ({ updateBorders: { range: r, ...b } });
  const all = { top: thin, bottom: thin, left: thin, right: thin, innerHorizontal: thin, innerVertical: thin };
  const width = (c0: number, c1: number, px: number) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: "COLUMNS", startIndex: c0, endIndex: c1 },
      properties: { pixelSize: px },
      fields: "pixelSize",
    },
  });

  const requests: object[] = [
    // Base font for the whole table.
    fmt(range(0, lastRow, 0, columns), { textFormat: { fontFamily: "Calibri" }, verticalAlignment: "BOTTOM" }, "textFormat.fontFamily,verticalAlignment"),
    // Column widths from the original.
    width(0, 1, 48),
    width(1, 2, 135),
    width(2, 3, 100),
    width(3, 4, 43),
    width(4, 5, 75),
    width(FIRST_WEEK, extra, 56),
    width(extra, extra + 1, 100),
    width(legend, legend + 2, 100),
    // Header row.
    fmt(range(0, 1, 0, extra + 1), { horizontalAlignment: "CENTER", wrapStrategy: "WRAP" }, "horizontalAlignment,wrapStrategy"),
    borders(range(0, 1, 0, extra), all),
    borders(range(0, 1, 3, 4), { right: medium }),
  ];

  for (const r of sectionRows) {
    requests.push(
      fmt(range(r, r + 1, 0, extra), { backgroundColor: GREY }, "backgroundColor"),
      borders(range(r, r + 1, 0, extra), { top: thin, bottom: thin }),
      borders(range(r, r + 1, 3, 4), { right: medium }),
      { mergeCells: { range: range(r, r + 1, 0, 4), mergeType: "MERGE_ALL" } },
    );
  }

  for (const { start, end } of blocks) {
    if (end <= start) continue;
    requests.push(
      borders(range(start, end, 1, 3), all),
      borders(range(start, end, 3, 4), { ...all, right: medium }),
      borders(range(start, end, 4, 5), { top: thin, bottom: thin, right: thin, innerHorizontal: thin }),
      fmt(range(start, end, 4, 5), { horizontalAlignment: "CENTER" }, "horizontalAlignment"),
      borders(range(start, end, FIRST_WEEK, extra), all),
      fmt(range(start, end, FIRST_WEEK, extra + 1), { horizontalAlignment: "CENTER" }, "horizontalAlignment"),
      {
        setDataValidation: {
          range: range(start, end, FIRST_WEEK, extra),
          rule: {
            condition: { type: "ONE_OF_LIST", values: ["N", "A", "P", ".", "N/A"].map((v) => ({ userEnteredValue: v })) },
            showCustomUi: true,
            strict: false,
          },
        },
      },
    );
  }

  // Conditional colours: executives and grades on the name, P/A/N on attendance cells.
  const rules: object[] = [
    {
      ranges: [range(1, lastRow, 1, 4)],
      booleanRule: {
        condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: '=REGEXMATCH($B2,"(?i)-\\s*exec")' }] },
        format: { backgroundColor: PINK },
      },
    },
    ...GRADES.map(([g, color]) => ({
      ranges: [range(1, lastRow, 1, 2)],
      booleanRule: {
        condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: `=$D2=${g}` }] },
        format: { backgroundColor: color },
      },
    })),
    ...(
      [
        ["P", PRESENT],
        ["N", NOTIFIED],
        ["A", ABSENT],
      ] as const
    ).map(([text, color]) => ({
      ranges: [range(1, lastRow, FIRST_WEEK, extra)],
      booleanRule: { condition: { type: "TEXT_EQ", values: [{ userEnteredValue: text }] }, format: { backgroundColor: color } },
    })),
  ];
  rules.forEach((rule, index) => requests.push({ addConditionalFormatRule: { rule, index } }));

  // Legend box.
  requests.push(
    { mergeCells: { range: range(LEGEND_TOP, LEGEND_TOP + 2, legend, legend + 2), mergeType: "MERGE_ALL" } },
    fmt(
      range(LEGEND_TOP, LEGEND_TOP + 2, legend, legend + 2),
      { horizontalAlignment: "CENTER", verticalAlignment: "MIDDLE", textFormat: { fontFamily: "Calibri", fontSize: 16 } },
      "horizontalAlignment,verticalAlignment,textFormat",
    ),
    borders(range(LEGEND_TOP, legendBottom, legend, legend + 2), { top: medium, bottom: medium, left: medium, right: medium }),
    borders(range(LEGEND_TOP, LEGEND_TOP + 2, legend, legend + 2), { bottom: medium }),
  );
  legendRows.forEach(([, color], i) => {
    const r = LEGEND_TOP + 2 + i;
    requests.push({ mergeCells: { range: range(r, r + 1, legend, legend + 2), mergeType: "MERGE_ALL" } });
    if (color) requests.push(fmt(range(r, r + 1, legend, legend + 2), { backgroundColor: color }, "backgroundColor"));
  });

  await google("POST", `${base}:batchUpdate`, { requests });

  // --- "Past tutors" tab ------------------------------------------------------------
  if (!meta.sheets.some((s) => s.properties.title === "Past tutors")) {
    const added = await google<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>("POST", `${base}:batchUpdate`, {
      requests: [{ addSheet: { properties: { title: "Past tutors", tabColorStyle: { rgbColor: rgb(1, 0, 0) } } } }],
    });
    const past = added.replies[0].addSheet.properties.sheetId;
    await google("POST", `${base}/values:batchUpdate`, {
      valueInputOption: "RAW",
      data: [{ range: "'Past tutors'!A1", values: [["Name", "Email Address ", "Hours"]] }],
    });
    await google("POST", `${base}:batchUpdate`, {
      requests: [
        {
          repeatCell: {
            range: { sheetId: past, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 3 },
            cell: { userEnteredFormat: { backgroundColor: rgb(0.937, 0.937, 0.937) } },
            fields: "userEnteredFormat.backgroundColor",
          },
        },
        ...[218, 144, 100].map((px, i) => ({
          updateDimensionProperties: {
            range: { sheetId: past, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 },
            properties: { pixelSize: px },
            fields: "pixelSize",
          },
        })),
      ],
    });
  }

  // The app's own tabs (Students, Sign-in Log, ...), created with their headers.
  await new GoogleStore(id).read(APP_TABS);

  return { copied: kept.length, skipped: opts.tutors.length - kept.length };
}

"""Load a tutor hour log (.xlsx) into the local development data file.

    python scripts/import_xlsx.py "path/to/TUTORS hour log.xlsx"

Only needed when running without Google Sheets: it copies the first sheet
into .data/sheets.json as the "Weekly Log" tab (set TUTOR_TAB to change the
name). In production the app reads your Google Sheet directly, so there is
nothing to import. Uses only the Python standard library.
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

M = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def col_index(ref):
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group():
        n = n * 26 + ord(ch) - 64
    return n - 1


def shift_rows(formula, delta):
    """Move relative row numbers in a shared formula down by `delta` rows."""
    return re.sub(r"(\$?[A-Z]{1,3})(\d+)", lambda m: m.group(1) + str(int(m.group(2)) + delta), formula)


def read_first_sheet(path):
    z = zipfile.ZipFile(path)
    strings = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall(M + "si"):
            strings.append("".join(t.text or "" for t in si.iter(M + "t")))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    first = ET.fromstring(z.read("xl/workbook.xml")).find(M + "sheets")[0]
    target = rels[first.get(R + "id")].lstrip("/")
    root = ET.fromstring(z.read(target if target.startswith("xl/") else "xl/" + target))

    grid, shared = [], {}
    for row in root.find(M + "sheetData").findall(M + "row"):
        r = int(row.get("r")) - 1
        for c in row.findall(M + "c"):
            f, v = c.find(M + "f"), c.find(M + "v")
            value = v.text if v is not None and v.text else ""
            if c.get("t") == "s" and value:
                value = strings[int(value)]
            elif re.fullmatch(r"-?\d+\.0", value):
                value = value[:-2]
            if f is not None:
                if f.get("t") == "shared":
                    if f.text:
                        shared[f.get("si")] = (f.text, r)
                    master, master_row = shared[f.get("si")]
                    value = "=" + shift_rows(master, r - master_row)
                elif f.text:
                    value = "=" + f.text
            if value == "":
                continue
            while len(grid) <= r:
                grid.append([])
            ci = col_index(c.get("r"))
            while len(grid[r]) <= ci:
                grid[r].append("")
            grid[r][ci] = value
    return grid


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    grid = read_first_sheet(sys.argv[1])
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".data", "sheets.json")
    data = {}
    if os.path.exists(out):
        with open(out, encoding="utf-8") as fh:
            data = json.load(fh)
    tab = os.environ.get("TUTOR_TAB", "Weekly Log")
    data[tab] = grid
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=1, ensure_ascii=False)
    print(f'Imported {len(grid)} rows into "{tab}" -> {out}')


if __name__ == "__main__":
    main()

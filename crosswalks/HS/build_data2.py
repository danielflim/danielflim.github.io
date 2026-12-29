#!/usr/bin/env python3
"""
Builds the combined dataset for the Hawaii Math Standards Crosswalk webpage
from the two public Google Sheets workbooks.

Usage:
    python3 build_data.py            # Parse existing data/sheet1.xlsx & data/sheet2.xlsx
    python3 build_data.py --refresh  # Re-download both Google Sheets first, then parse
"""

import argparse
import json
import os
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")

SHEET1_URL = "https://docs.google.com/spreadsheets/d/1srBoIemSGcnAoNXhvwgpSoDdB08VCVMp3qcyZWunVhw/export?format=xlsx"
SHEET2_URL = "https://docs.google.com/spreadsheets/d/12ES2be6DsRcTh5i6nNQ_ZSBp-fbrnT11FKEpGbTgaRU/export?format=xlsx"

SHEET1_PATH = os.path.join(DATA_DIR, "sheet1.xlsx")
SHEET2_PATH = os.path.join(DATA_DIR, "sheet2.xlsx")

TARGET_SHEET2_TABS = [
    "6-8",
    "Algebra 1 + Data Analytics",
    "Geometry + Probability",
    "Algebra 2",
    "Quantitative Reasoning",
]

# Known typo in Sheet 1 (Algebra tab, A.REI.7): "A.2.3" refers to "A2.2.3"
CODE_ALIASES = {
    "A.2.3": "A2.2.3",
}

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}

PHRASE_STOPWORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by",
    "at", "from", "as", "is", "are", "be", "that", "this", "these", "those",
    "it", "its", "their", "they", "them", "such", "into", "within", "using",
    "use", "when", "where", "between", "about", "through", "not", "but", "if",
    "can", "may", "will", "how", "why", "what", "which", "who", "one", "two",
    "more", "all", "any", "both", "each", "other", "than", "then", "so",
}
TRAILING_TRIM_WORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by",
    "at", "from", "as", "that",
}
LEADING_TRIM_WORDS = {"and", "or"}

PHRASE_TOKEN_RE = re.compile(
    r"\\\((?:.|\n)*?\\\)|\\\[(?:.|\n)*?\\\]|<[^>]+>|[.;?!()]|[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*"
)


def extract_phrase_tokens(text: str):
    """Tokenize text into words with char spans, treating LaTeX/HTML/sentence breaks as barriers."""
    tokens = []
    for m in PHRASE_TOKEN_RE.finditer(text):
        s = m.group(0)
        if s.startswith("\\(") or s.startswith("\\[") or s.startswith("<") or s in ".;?!()":
            tokens.append({"norm": None, "start": m.start(), "end": m.end()})
        else:
            tokens.append({"norm": s.lower(), "start": m.start(), "end": m.end()})
    return tokens


def merge_char_spans(spans):
    """Merge overlapping or adjacent [start, end] character spans."""
    if not spans:
        return []
    ordered = sorted(spans, key=lambda x: (x[0], x[1]))
    merged = [list(ordered[0])]
    for s, e in ordered[1:]:
        if s <= merged[-1][1]:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    return merged


def find_shared_phrase_spans(ccss_text: str, hi_text: str):
    """
    Find verbatim shared phrases between a CCSS description and a Hawaii standard description.
    Requires >=2 words with >=2 non-stopword content words, never crossing LaTeX or sentence breaks.
    Returns (ccss_spans, hi_spans) as lists of [start, end] character indices.
    """
    if not ccss_text or not hi_text:
        return [], []

    t1 = extract_phrase_tokens(ccss_text)
    t2 = extract_phrase_tokens(hi_text)
    n1, n2 = len(t1), len(t2)
    m1 = [False] * n1
    m2 = [False] * n2

    dp = [[0] * (n2 + 1) for _ in range(n1 + 1)]
    for i in range(n1 - 1, -1, -1):
        for j in range(n2 - 1, -1, -1):
            if t1[i]["norm"] is not None and t1[i]["norm"] == t2[j]["norm"]:
                dp[i][j] = dp[i + 1][j + 1] + 1

    for i in range(n1):
        for j in range(n2):
            run_len = dp[i][j]
            if run_len < 2:
                continue
            if i > 0 and j > 0 and t1[i - 1]["norm"] is not None and t1[i - 1]["norm"] == t2[j - 1]["norm"]:
                continue

            s_off, e_off = 0, run_len
            while s_off < e_off and t1[i + s_off]["norm"] in LEADING_TRIM_WORDS:
                s_off += 1
            while e_off > s_off and t1[i + e_off - 1]["norm"] in TRAILING_TRIM_WORDS:
                e_off -= 1
            if e_off - s_off < 2:
                continue

            words = [t1[i + k]["norm"] for k in range(s_off, e_off)]
            content_words = [w for w in words if w not in PHRASE_STOPWORDS]
            if len(content_words) >= 2:
                for k in range(s_off, e_off):
                    m1[i + k] = True
                    m2[j + k] = True

    def flags_to_spans(tokens, flags):
        spans = []
        idx = 0
        while idx < len(tokens):
            if flags[idx]:
                s, e = tokens[idx]["start"], tokens[idx]["end"]
                idx += 1
                while idx < len(tokens) and flags[idx]:
                    e = tokens[idx]["end"]
                    idx += 1
                spans.append([s, e])
            else:
                idx += 1
        return spans

    return flags_to_spans(t1, m1), flags_to_spans(t2, m2)


def col_to_idx(col_str: str) -> int:
    idx = 0
    for c in col_str:
        idx = idx * 26 + (ord(c) - ord("A") + 1)
    return idx - 1


def download_sheets():
    os.makedirs(DATA_DIR, exist_ok=True)
    cache_buster = int(time.time() * 1000)

    for url, dest in [(SHEET1_URL, SHEET1_PATH), (SHEET2_URL, SHEET2_PATH)]:
        sep = "&" if "?" in url else "?"
        fresh_url = f"{url}{sep}_={cache_buster}"

        req = urllib.request.Request(
            fresh_url,
            headers={
                "Cache-Control": "no-cache, no-store, must-revalidate",
                "Pragma": "no-cache",
                "Expires": "0",
                "User-Agent": "Mozilla/5.0",
            },
        )

        print(f"Downloading {fresh_url} -> {dest}")
        tmp_dest = f"{dest}.tmp"
        with urllib.request.urlopen(req, timeout=30) as resp, open(tmp_dest, "wb") as out:
            data = resp.read()
            out.write(data)

        # Atomically replace the old file only after a full download succeeds
        os.replace(tmp_dest, dest)
        print(f"  Saved {len(data):,} bytes")


def classify_color(color_dict, theme_colors):
    """Map an xlsx color specification to a semantic priority level."""
    if not color_dict:
        return "neutral", None
    hex_val = None
    if "rgb" in color_dict:
        rgb = color_dict["rgb"].upper()
        hex_val = rgb[-6:] if len(rgb) >= 6 else rgb
    elif "theme" in color_dict:
        t_idx = int(color_dict["theme"])
        hex_val = theme_colors.get(t_idx)

    if not hex_val:
        return "neutral", None

    # Sheet 1 Key tab colors:
    # Green (#34A853): Prioritize Importance / SBA Priority Standard
    # Orange (#FF6D01, #FF9900): Reduce Normal Emphasis / SBA Supporting Standard
    # Dark Red (#980000): Eliminate Content to Save Time
    if hex_val == "34A853":
        return "prioritize", f"#{hex_val}"
    if hex_val in ("FF6D01", "FF9900"):
        return "reduce", f"#{hex_val}"
    if hex_val == "980000":
        return "eliminate", f"#{hex_val}"
    return "neutral", f"#{hex_val}"


def split_pipes_outside_math(text: str):
    """Split text on ' | ' while ignoring any '|' inside \\(...\\) or \\[...\\]."""
    if not text:
        return []
    parts = []
    buf = []
    in_inline = False
    in_display = False
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if not in_inline and not in_display:
            if ch == "\\" and nxt == "(":
                in_inline = True
                buf.append("\\(")
                i += 2
                continue
            if ch == "\\" and nxt == "[":
                in_display = True
                buf.append("\\[")
                i += 2
                continue
            if text[i : i + 3] == " | ":
                part = "".join(buf).strip()
                if part:
                    parts.append(part)
                buf = []
                i += 3
                continue
        elif in_inline and ch == "\\" and nxt == ")":
            in_inline = False
            buf.append("\\)")
            i += 2
            continue
        elif in_display and ch == "\\" and nxt == "]":
            in_display = False
            buf.append("\\]")
            i += 2
            continue
        buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def clean_rich_field(raw: str):
    """
    Parse a Sheet 2 Clarifications or Limitations cell into a list of clean items.
    Returns [] if the cell is empty or 'None'.
    """
    if not raw:
        return []
    s = raw.strip()
    if not s or s.lower() == "none":
        return []
    # Normalize stray newlines around pipe separators
    s = re.sub(r"\s*\|\s*\n+\s*", " | ", s)
    items = split_pipes_outside_math(s)
    return [it.strip() for it in items if it.strip()]


def parse_sheet2(path: str):
    """Index all Hawaii standards from the 4 specified high school tabs."""
    standards = {}
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            sst = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in sst.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in si.findall(".//m:t", NS)))

        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        for s in wb.findall(".//m:sheet", NS):
            tab_name = s.attrib["name"]
            if tab_name not in TARGET_SHEET2_TABS:
                continue
            rid = s.attrib[
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
            ]
            target = rel_map[rid]
            if not target.startswith("xl/"):
                target = "xl/" + target.lstrip("/")
            ws = ET.fromstring(z.read(target))

            header_map = {}
            for row in ws.findall(".//m:sheetData/m:row", NS):
                r_idx = int(row.attrib["r"])
                vals = {}
                for c in row.findall("m:c", NS):
                    ci = col_to_idx(re.match(r"[A-Z]+", c.attrib["r"]).group(0))
                    t = c.attrib.get("t")
                    v = c.find("m:v", NS)
                    if t == "s" and v is not None:
                        vals[ci] = shared[int(v.text)]
                    elif v is not None:
                        vals[ci] = v.text or ""
                if r_idx == 1:
                    for ci, h in vals.items():
                        header_map[h.strip()] = ci
                    continue

                code = vals.get(header_map["Code"], "").strip()
                if not code:
                    continue

                standards[code] = {
                    "code": code,
                    "course": tab_name,
                    "domain": vals.get(header_map["Domain"], "").strip(),
                    "cluster": vals.get(header_map["Cluster"], "").strip(),
                    "description": vals.get(header_map["Description"], "").strip(),
                    "clarifications": clean_rich_field(
                        vals.get(header_map["Clarifications"], "")
                    ),
                    "limitations": clean_rich_field(
                        vals.get(header_map["Limitations"], "")
                    ),
                }
    return standards


def parse_sheet1(path: str, hi_standards: dict):
    """Parse all subject tabs and the Key legend from Sheet 1."""
    tabs = []
    legend = []

    with zipfile.ZipFile(path) as z:
        # Read theme colors
        theme_colors = {}
        if "xl/theme/theme1.xml" in z.namelist():
            theme = ET.fromstring(z.read("xl/theme/theme1.xml"))
            clr = theme.find(".//a:clrScheme", NS)
            if clr is not None:
                for i, child in enumerate(clr):
                    srgb = child.find("a:srgbClr", NS)
                    sysclr = child.find("a:sysClr", NS)
                    if srgb is not None:
                        theme_colors[i] = srgb.attrib["val"].upper()
                    elif sysclr is not None and "lastClr" in sysclr.attrib:
                        theme_colors[i] = sysclr.attrib["lastClr"].upper()

        # Read cell font styles
        styles = ET.fromstring(z.read("xl/styles.xml"))
        fonts = []
        for f in styles.findall(".//m:fonts/m:font", NS):
            c = f.find("m:color", NS)
            fonts.append(c.attrib if c is not None else None)
        xfs = [
            fonts[int(xf.attrib.get("fontId", 0))]
            for xf in styles.findall(".//m:cellXfs/m:xf", NS)
        ]

        # Read sharedStrings preserving rich-text runs and colors
        shared_runs = []
        sst = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in sst.findall("m:si", NS):
            r_els = si.findall("m:r", NS)
            if r_els:
                runs = []
                for r in r_els:
                    t = r.find("m:t", NS)
                    rpr = r.find("m:rPr", NS)
                    c = rpr.find("m:color", NS) if rpr is not None else None
                    runs.append((t.text if t is not None else "", c.attrib if c is not None else None))
                shared_runs.append(runs)
            else:
                t = si.find("m:t", NS)
                shared_runs.append([(t.text if t is not None else "", None)])

        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        for s in wb.findall(".//m:sheet", NS):
            name = s.attrib["name"]
            rid = s.attrib[
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
            ]
            target = rel_map[rid]
            if not target.startswith("xl/"):
                target = "xl/" + target.lstrip("/")
            ws = ET.fromstring(z.read(target))

            if name == "Key":
                for row in ws.findall(".//m:sheetData/m:row", NS):
                    cells = {}
                    for c in row.findall("m:c", NS):
                        ci = col_to_idx(re.match(r"[A-Z]+", c.attrib["r"]).group(0))
                        t = c.attrib.get("t")
                        v = c.find("m:v", NS)
                        st = int(c.attrib.get("s", 0))
                        if t == "s" and v is not None:
                            txt = "".join(x[0] for x in shared_runs[int(v.text)]).strip()
                            level, hex_c = classify_color(xfs[st], theme_colors)
                            cells[ci] = (txt, level, hex_c)
                    if 0 in cells and 1 in cells:
                        label_txt, lvl0, hex0 = cells[0]
                        desc_txt, lvl1, hex1 = cells[1]
                        if label_txt.startswith("Bolded"):
                            continue
                        legend.append(
                            {
                                "appliesTo": label_txt,
                                "level": lvl0 if lvl0 != "neutral" else lvl1,
                                "color": hex0 or hex1,
                                "description": desc_txt,
                            }
                        )
                continue

            # Regular subject tab
            tab_rows = []
            current_domain = ""
            subtitle = ""

            for row in ws.findall(".//m:sheetData/m:row", NS):
                r_idx = int(row.attrib["r"])
                vals = {}
                col_b_runs = None
                col_b_style = None

                for c in row.findall("m:c", NS):
                    ci = col_to_idx(re.match(r"[A-Z]+", c.attrib["r"]).group(0))
                    t = c.attrib.get("t")
                    v = c.find("m:v", NS)
                    st = int(c.attrib.get("s", 0))
                    if t == "s" and v is not None:
                        runs = shared_runs[int(v.text)]
                        vals[ci] = "".join(x[0] for x in runs)
                        if ci == 1:
                            col_b_runs = runs
                            col_b_style = xfs[st]
                    elif v is not None:
                        vals[ci] = v.text or ""

                if r_idx == 1:
                    continue
                if r_idx == 2:
                    subtitle = vals.get(0, "").strip()
                    continue

                domain_raw = vals.get(0, "").strip()
                ccss_code_raw = vals.get(2, "").strip()
                ccss_desc_raw = vals.get(3, "").strip()
                hi_codes_raw = vals.get(4, "").strip()

                # Skip empty trailing rows
                if not domain_raw and not ccss_code_raw and not ccss_desc_raw and not hi_codes_raw:
                    continue

                if domain_raw:
                    current_domain = domain_raw
                elif not current_domain:
                    # Geometry rows 3-5 are 8.G.6-8.G.8 before "Congruence" starts at row 6
                    if ccss_code_raw.startswith("8.G."):
                        current_domain = "Pythagorean Theorem (Grade 8 Prerequisite)"
                    else:
                        current_domain = "General"

                # Normalize minor typos in CCSS code whitespace (e.g., "N.Q .1" -> "N.Q.1")
                ccss_code = re.sub(r"\s+\.", ".", re.sub(r"\s+", " ", ccss_code_raw))

                # Parse affected tags from Col B with per-line color semantics
                affected = []
                if col_b_runs:
                    for txt, clr in col_b_runs:
                        eff_clr = clr if clr is not None else col_b_style
                        level, hex_c = classify_color(eff_clr, theme_colors)
                        for line in txt.splitlines():
                            tag = line.strip()
                            if tag:
                                affected.append(
                                    {
                                        "tag": tag,
                                        "level": level,
                                        "color": hex_c,
                                    }
                                )

                # Parse comma-separated Hawaii standard codes from Col E
                hi_entries = []
                ccss_shared_spans_all = []
                if hi_codes_raw:
                    for raw_code in [c.strip() for c in hi_codes_raw.split(",") if c.strip()]:
                        resolved_code = CODE_ALIASES.get(raw_code, raw_code)
                        info = hi_standards.get(resolved_code)
                        if info:
                            entry = dict(info)
                            if resolved_code != raw_code:
                                entry["sourceCode"] = raw_code
                            entry["found"] = True
                            c_spans, h_spans = find_shared_phrase_spans(
                                ccss_desc_raw, entry["description"]
                            )
                            entry["sharedSpans"] = h_spans
                            ccss_shared_spans_all.extend(c_spans)
                            hi_entries.append(entry)
                        else:
                            hi_entries.append(
                                {
                                    "code": raw_code,
                                    "course": None,
                                    "domain": "",
                                    "cluster": "",
                                    "description": "",
                                    "clarifications": [],
                                    "limitations": [],
                                    "sharedSpans": [],
                                    "found": False,
                                }
                            )

                tab_rows.append(
                    {
                        "rowNumber": r_idx,
                        "domain": current_domain,
                        "affected": affected,
                        "ccssCode": ccss_code,
                        "ccssDescription": ccss_desc_raw,
                        "ccssSharedSpans": merge_char_spans(ccss_shared_spans_all),
                        "isNew": ccss_code.upper() == "NEW",
                        "hawaiiStandards": hi_entries,
                    }
                )

            tabs.append(
                {
                    "id": re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"),
                    "name": name,
                    "subtitle": subtitle,
                    "rows": tab_rows,
                }
            )

    return tabs, legend


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="Re-download both Google Sheets")
    args = parser.parse_args()

    if args.refresh:
        download_sheets()

    hi_standards = parse_sheet2(SHEET2_PATH)
    tabs, legend = parse_sheet1(SHEET1_PATH, hi_standards)

    total_rows = sum(len(t["rows"]) for t in tabs)
    mapped_rows = sum(1 for t in tabs for r in t["rows"] if r["hawaiiStandards"])
    total_hi_refs = sum(len(r["hawaiiStandards"]) for t in tabs for r in t["rows"])
    missing_hi_refs = [
        (t["name"], r["ccssCode"], h["code"])
        for t in tabs
        for r in t["rows"]
        for h in r["hawaiiStandards"]
        if not h["found"]
    ]

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sources": {
            "crosswalkUrl": "https://docs.google.com/spreadsheets/d/1srBoIemSGcnAoNXhvwgpSoDdB08VCVMp3qcyZWunVhw/edit?usp=sharing",
            "standardsUrl": "https://docs.google.com/spreadsheets/d/12ES2be6DsRcTh5i6nNQ_ZSBp-fbrnT11FKEpGbTgaRU/edit?usp=sharing",
        },
        "legend": legend,
        "courses": TARGET_SHEET2_TABS,
        "stats": {
            "tabCount": len(tabs),
            "totalRows": total_rows,
            "mappedRows": mapped_rows,
            "totalHawaiiReferences": total_hi_refs,
            "indexedHawaiiStandards": len(hi_standards),
            "missingReferences": len(missing_hi_refs),
        },
        "tabs": tabs,
    }

    json_path = os.path.join(BASE_DIR, "data.json")
    js_path = os.path.join(BASE_DIR, "data.js")

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)

    with open(js_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by build_data.py\n")
        f.write("window.STANDARDS_DATA = ")
        json.dump(payload, f, ensure_ascii=False)
        f.write(";\n")

    print("Build complete!")
    print(f"  Indexed Hawaii standards (4 tabs): {len(hi_standards)}")
    print(f"  Subject tabs: {len(tabs)}")
    for t in tabs:
        m = sum(1 for r in t["rows"] if r["hawaiiStandards"])
        print(f"    - {t['name']}: {len(t['rows'])} rows ({m} mapped to Hawaii standards)")
    print(f"  Total Hawaii standard references: {total_hi_refs}")
    print(f"  Unmatched Hawaii standard references: {len(missing_hi_refs)}")
    for miss in missing_hi_refs:
        print(f"    ! {miss}")


if __name__ == "__main__":
    main()
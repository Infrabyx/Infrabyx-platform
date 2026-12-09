"""Golden fixtures for @infrabyx/returns-kernel's CIC files, from the owner's Returns Desk oracle.

The oracle is the owner's Returns Desk pack (`docs/specs/returns-desk/` in FinbyxCl at 2fbe626 and
ComplyCl at 311fedc, identical; read only, never copied into this public repository). This script:

1. checks every file of the pack against the pack's own SHA256SUMS;
2. copies `tools/cic_commercial.py`, `tools/cic_tools.py` and `tools/ucrf_spec.json` to a scratch
   folder and, with `--rounding half-up` (the default, owner's answer 2, R1-D-401), changes the one
   line of `cic_tools.amount` that rounds (Python's `round()`, half to even) to round half up, and,
   with `--product-order credit-card-first` (the default, owner's answer to #256 (b), R1-D-408),
   moves `('CREDIT CARD', '10')` to the head of `cic_tools.PRODUCT`, so that "Credit Card" is not
   read as "CAR" (01, auto loan);
3. runs the oracle's own tests (`tools/test_cic.py`) against the copy;
4. builds fictitious workbooks from the pack's commercial master, runs the oracle on them and on
   fictitious consumer rows, and writes the outputs, with SHA256SUMS, to the output folder.

Every name, identifier, address and amount below is fictitious. Nothing here is a real client's data.

Run from the repository root (Python 3.13 with openpyxl, as the pack's tools/requirements.txt says):
    python3 -I packages/returns-kernel/scripts/cic-fixtures.py <pack folder> <output folder> \
        [--rounding half-up|half-even] [--product-order credit-card-first|as-filed]
The fixtures in packages/returns-kernel/test/fixtures/cic were written with the defaults;
fixtures/README.md gives the commands, both copies' SHA-256 and the outputs each change alters.
"""
import argparse, base64, csv, datetime as dt, hashlib, importlib, io, json, os, shutil, subprocess, sys, tempfile

ROUND_LINE = "    n = int(round(n))\n"
HALF_UP_LINE = "    n = int(__import__('decimal').Decimal(str(n)).to_integral_value(rounding='ROUND_HALF_UP'))\n"
# Owner, 9 Dec 2026, #256 (b), R1-D-408: "CREDIT CARD" is tested first, so "Credit Card" is no longer
# read as "CAR" (01, auto loan); the oracle as filed lists it after "CAR".
CARD_ENTRY = " ('CREDIT CARD', '10'),"
PRODUCT_HEAD = "PRODUCT = ["
TOOLS = ["cic_commercial.py", "cic_tools.py", "ucrf_spec.json", "test_cic.py"]
MASTER = "masters/Commercial Segment Workbook MASTER.xlsx"
MEMBERS = {"cibil": "NB12345671", "crif": "HM00012345", "equifax": "EQ00012345", "experian": "EX00012345"}


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def check_pack(pack):
    sums = {}
    for line in open(os.path.join(pack, "SHA256SUMS"), encoding="utf-8"):
        if line.strip():
            h, name = line.rstrip("\n").split("  ", 1)
            sums[name.lstrip("./")] = h
    for name, h in sums.items():
        if sha(os.path.join(pack, name)) != h:
            sys.exit("%s does not match the pack's SHA256SUMS" % name)
    for name in ["tools/" + t for t in TOOLS] + [MASTER]:
        if name not in sums:
            sys.exit("%s is not listed in the pack's SHA256SUMS" % name)
    return sums


def oracle_copy(pack, rounding, product_order, where):
    for t in TOOLS:
        shutil.copyfile(os.path.join(pack, "tools", t), os.path.join(where, t))
    p = os.path.join(where, "cic_tools.py")
    src = open(p, encoding="utf-8").read()
    if rounding == "half-up":
        if src.count(ROUND_LINE) != 1:
            sys.exit("cic_tools.py: the rounding line was not found exactly once")
        src = src.replace(ROUND_LINE, HALF_UP_LINE)
    if product_order == "credit-card-first":
        if src.count(CARD_ENTRY) != 1 or src.count(PRODUCT_HEAD) != 1:
            sys.exit("cic_tools.py: the product list or its credit card entry was not found exactly once")
        src = src.replace(CARD_ENTRY, "").replace(PRODUCT_HEAD, PRODUCT_HEAD + CARD_ENTRY.strip() + " ")
    open(p, "w", encoding="utf-8", newline="").write(src)
    return {t: sha(os.path.join(where, t)) for t in TOOLS}


# ------------------------------------------------------------------ output helpers
class Out:
    def __init__(self, root):
        self.root = root
        self.files = []

    def path(self, rel):
        p = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        self.files.append(rel)
        return p

    def json(self, rel, value):
        with open(self.path(rel), "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(value, indent=1, ensure_ascii=True, sort_keys=True) + "\n")

    def copy(self, rel, src):
        shutil.copyfile(src, self.path(rel))

    def sums(self):
        with open(os.path.join(self.root, "SHA256SUMS"), "w", encoding="utf-8", newline="\n") as f:
            for rel in sorted(self.files):
                f.write("%s  %s\n" % (sha(os.path.join(self.root, rel)), rel))


def cell(v):
    """A raw workbook cell as JSON: text as a string, a number as {"n": Python repr}, a date as {"d": ISO}."""
    if v is None:
        return None
    if isinstance(v, bool):
        raise ValueError("boolean cell")
    if isinstance(v, (int, float)):
        return {"n": repr(v)}
    if isinstance(v, dt.datetime):
        return {"d": v.isoformat()}
    if isinstance(v, dt.date):
        return {"d": v.isoformat()}
    return str(v)


# ------------------------------------------------------------------ commercial workbooks
def workbook(master, path, hd, rows):
    """Fills a copy of the master: hd = [member, previous member, created, reporting, cycle]; rows = (sheet, a/c no., {field no: value})."""
    import openpyxl
    wb = openpyxl.load_workbook(master)
    ws = wb["HD"]
    for i, v in enumerate(hd, start=2):
        ws.cell(2, i, v)
    nxt = {}
    for sheet, acc, fields in rows:
        ws = wb[sheet]
        r = nxt.get(sheet, 2)
        nxt[sheet] = r + 1
        ws.cell(r, 1, acc)
        ws.cell(r, 3, sheet)
        for no, v in fields.items():
            ws.cell(r, 2 + no, v)
    wb.save(path)


def raw_rows(C, path):
    """The rows the oracle's read_workbook keeps, as raw cells (before its cleaning), in sheet order.
    Cross-checked: the oracle's own cleaning of these cells gives exactly read_workbook's records."""
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    out = {"header": None, "rows": []}
    h = C._header(wb["HD"])
    r0, i, end, _ = h
    for row in wb["HD"].iter_rows(min_row=r0 + 1, values_only=True):
        if C._s(row[i]) == "HD":
            out["header"] = [cell(c) for c in row[i:end]]
            break
    for name in C.DATA_SHEETS:
        ws = wb[name]
        r0, i, end, acc = C._header(ws)
        for rn, row in enumerate(ws.iter_rows(min_row=r0 + 1, values_only=True), start=r0 + 1):
            row = list(row) + [None] * (end - len(row))
            if not C._s(row[acc]) or C._s(row[i]) != name or not any(C._s(c) for c in row[i + 1:end]):
                continue
            out["rows"].append({"accountKey": cell(row[acc]), "cells": [cell(c) for c in row[i:end]], "segment": name})
    hd, order, recs, issues = C.read_workbook(path)
    again = {}
    for r in out["rows"]:
        a = C._s(r["accountKey"] if not isinstance(r["accountKey"], dict) else _back(r["accountKey"]))
        f = [C._s(_back(c)) for c in r["cells"]]
        f += [""] * (C.SEG_FIELDS[r["segment"]] - len(f))
        again.setdefault(a, []).append(f[:C.SEG_FIELDS[r["segment"]]])
    assert again == {a: [x[2] for x in recs[a]] for a in order}, "raw rows do not reproduce read_workbook"
    assert issues == [], issues
    return out


def _back(c):
    if c is None or isinstance(c, str):
        return c
    if "n" in c:
        v = c["n"]
        return float(v) if any(ch in v for ch in ".eEn") else int(v)
    return dt.datetime.fromisoformat(c["d"])


def cr(acct, sanction="01042025", amount="5000000", bal="4120500", ac="0000", ac_date="30112026", overdue="0", buckets=("", "", "", "", ""), status="01", status_date="30112026", more=None):
    f = {2: acct, 4: sanction, 5: amount, 6: "INR", 7: "0100", 8: "60", 9: "03", 11: bal, 15: ac, 16: ac_date, 17: overdue,
         18: buckets[0], 19: buckets[1], 20: buckets[2], 21: buckets[3], 22: buckets[4], 26: status, 27: status_date, 35: "0"}
    f.update(more or {})
    return f


def bs(name, pan="", more=None):
    f = {2: "HO001", 4: name, 8: pan, 13: "11", 14: "01", 15: "01", 16: "01111"}
    f.update(more or {})
    return f


def as_(line1, city="PUNE", state="27", pin="411001", more=None):
    f = {2: "01", 4: line1, 7: city, 9: state, 10: pin, 11: "079"}
    f.update(more or {})
    return f


def me_rows(ref="30112026"):
    """The month-end portfolio (reference date 30 Nov 2026): five borrowers, account keys that sort as Excel sorts
    (numbers by value first, then text without case), every segment, and the characters the cleaning map replaces."""
    return [
        ("BS", "1002", bs("Sample\u00a0Agro Industries LLP", "AAKFS1234L", {5: "Sample\u2019s Agro"})),
        ("BS", "201", bs("Illustrative Traders Private Limited", "AAACI1234F")),
        ("BS", "cc-0003", bs("Bright\u200bLine Exports \u2013 Unit 2", "AAGFB5678K", {7: dt.datetime(2015, 6, 1)})),
        ("BS", "CC-0004", bs("\ufeffNorth Star Logistics \u2014 \u201cNSL\u201d", "AAHCN9012M")),
        ("BS", "TL-0005", bs("R\u00e9sum\u00e9 Prints LLP", "AAKFR3456N")),
        ("BS", "TL-0008", bs("Closed Accounts Trading Co", "AAHCC7890P")),
        ("AS", "201", as_("Plot 9, Industrial Area | Phase 2")),
        ("AS", "1002", as_("Village Road", "NASHIK", "27", "422001")),
        ("AS", "1002", as_("Godown 3, APMC Yard", "NASHIK", "27", "422003", {2: "02"})),
        ("AS", "cc-0003", as_("Shop 7\nMain Bazaar\r\nNear Clock Tower", "JAIPUR", "08", "302001")),
        ("AS", "CC-0004", as_("12 Transport Nagar", "NAGPUR", "27", "440001")),
        ("AS", "TL-0005", as_("5 Press Lane", "INDORE", "23", "452001")),
        ("AS", "TL-0008", as_("1 Old Market", "SURAT", "24", "395001")),
        ("RS", "1002", {3: "2", 4: "40", 8: "MR", 9: "Ramesh \u2013 Kumar Patil", 10: "02", 13: "12081975", 14: "ABCPP1234K", 33: "079"}),
        ("CR", "201", cr("201", amount=5000000, bal="4120500")),
        ("CR", "1002", cr("1002", amount="10000000", bal="8250000", ac="0000")),
        ("CR", "cc-0003", cr("cc-0003", amount="300000", bal=250000.0, ac="0045", overdue="15000", buckets=("5000", "10000", "", "", ""))),
        ("CR", "CC-0004", cr("CC-0004", amount="750000", bal="120000")),
        ("CR", "TL-0005", cr("TL-0005", amount="2500000", bal="2100000")),
        ("CR", "TL-0008", cr("TL-0008", amount="400000", bal="0", status="02", status_date="15112026")),
        ("GS", "1002", {3: "2", 8: "Meena\u00a0Patil", 9: "01", 12: "03031978", 13: "ABCPP5678M", 31: "079"}),
        ("SS", "1002", {2: "15000000", 3: "INR", 4: "001", 5: "01", 6: "31032026"}),
        ("CD", "1002", {2: "15102026", 3: "125000", 4: "000123", 5: "1", 7: "01"}),
    ]


def w1_rows():
    """The first weekly file (reference date 9 Dec 2026), from the month-end portfolio: 201 unchanged but for the rolling
    dates (not reported); 1002 balance changed (c); cc-0003 overdue, unchanged (d); CC-0004 closed (b); TL-0005 missing
    though open last time (an error); TL-0006 opened (a); TL-0007 only its address changed (c); TL-0008 closed before and
    absent now (not missing)."""
    rows = []
    for sheet, acc, f in me_rows():
        f = dict(f)
        if acc in ("TL-0005", "TL-0008"):
            continue
        if sheet == "CR":
            f[16] = "09122026" if f.get(16) else f.get(16)
            f[27] = "09122026" if f.get(27) else f.get(27)
            if acc == "1002":
                f[11] = "8100000"
            if acc == "CC-0004":
                f[26] = "02"
                f[11] = "0"
        rows.append((sheet, acc, f))
    rows += [
        ("BS", "TL-0006", bs("New Horizon Foods Private Limited", "AAICN2468Q")),
        ("AS", "TL-0006", as_("22 Food Park", "MYSURU", "29", "570001")),
        ("CR", "TL-0006", cr("TL-0006", sanction="05122026", amount="1500000", bal="1500000", ac_date="09122026", status_date="09122026")),
        ("BS", "TL-0007", bs("Address Change Textiles", "AAHCA1357R")),
        ("AS", "TL-0007", as_("40 Mill Road, New Unit", "SURAT", "24", "395003")),
        ("CR", "TL-0007", cr("TL-0007", amount="900000", bal="600000", ac_date="09122026", status_date="09122026")),
    ]
    return rows


def me_with_tl0007():
    """The month-end portfolio plus TL-0007 at its old address, so that its W1 address change is (c)."""
    return me_rows() + [
        ("BS", "TL-0007", bs("Address Change Textiles", "AAHCA1357R")),
        ("AS", "TL-0007", as_("40 Mill Road", "SURAT", "24", "395003")),
        ("CR", "TL-0007", cr("TL-0007", amount="900000", bal="600000")),
    ]


def defective_rows():
    """A workbook the checker must find fault with: every check of check_lines that a rendered file can fail."""
    return [
        ("BS", "D-01", bs("Bad PAN Enterprises", "ABCDE1234")),
        ("AS", "D-01", as_("1 Error Street", pin="41100")),
        ("CR", "D-01", cr("D-01", sanction="31022026", ac_date="2026-11-30", status_date="3011202")),
        ("BS", "D-02", bs("", "AAACD1111A", {5: "No Name"})),
        ("CR", "D-02", cr("", amount="100000", bal="50000")),
        ("BS", "D-03", bs("No Address Traders", "AAACD2222B")),
        ("CR", "D-03", cr("D-03")),
        ("BS", "D-04", bs("No Facility Traders", "AAACD3333C")),
        ("AS", "D-04", as_("4 Error Street")),
        ("BS", "D-05", bs("Caf\u00e9 \u00a7 Non-ASCII Traders", "AAACD4444D")),
        ("AS", "D-05", as_("5 Error Street")),
        ("CR", "D-05", cr("D-05")),
    ]


def commercial(C, master, out, scratch):
    res = {}
    # month end: build (CIBIL), fan-out to the four CICs, check each file
    wb_me = os.path.join(scratch, "Commercial-ME-30112026-NB12345671.xlsx")
    workbook(master, wb_me, ["", "", "03122026", "30112026", "ME"], me_with_tl0007())
    out.json("cic/commercial/me/input.json", raw_rows(C, wb_me))
    fan = os.path.join(scratch, "fanout")
    args = ["fanout", wb_me, "--outdir", fan] + sum([["--" + k, v] for k, v in MEMBERS.items()], [])
    res["fanout"] = run_cli(C, args)
    for f in sorted(os.listdir(fan)):
        out.copy("cic/commercial/me/fanout/" + f, os.path.join(fan, f))
    build = os.path.join(scratch, "build.tap")
    res["build"] = run_cli(C, ["build", wb_me, "--out", build, "--member", MEMBERS["cibil"]])
    out.copy("cic/commercial/me/build-NB12345671.tap", build)
    # a build without --member keeps the workbook's HD member (blank here) and the sheet order switch is not used
    checks = {}
    for f in sorted(os.listdir(fan)):
        e, w = C.check_lines(C.read_file(os.path.join(fan, f)), f.rsplit("-", 1)[1].split(".")[0])
        checks[f] = {"errors": e, "warnings": w}
    out.json("cic/commercial/me/checks.json", checks)

    # weekly W1: incremental against the CIBIL month-end file
    wb_w1 = os.path.join(scratch, "Commercial-W1-09122026-NB12345671.xlsx")
    workbook(master, wb_w1, ["", "", "10122026", "09122026", "W1"], w1_rows())
    out.json("cic/commercial/w1/input.json", raw_rows(C, wb_w1))
    prev = os.path.join(fan, "Commercial-ME-30112026-NB12345671.tap")
    inc = os.path.join(scratch, "incremental")
    args = ["incremental", wb_w1, "--previous", prev, "--outdir", inc] + sum([["--" + k, v] for k, v in MEMBERS.items()], [])
    res["incremental"] = run_cli(C, args)
    for f in sorted(os.listdir(inc)):
        out.copy("cic/commercial/w1/incremental/" + f, os.path.join(inc, f))
    lines, why, missing, total, issues = C.incremental(wb_w1, prev, MEMBERS["cibil"])
    out.json("cic/commercial/w1/reasons.json", {"missing": missing, "reasons": why, "total": total})
    # the full W1 file too (the fan-out of the W1 workbook), so the kernel's incremental can start from bytes
    fan1 = os.path.join(scratch, "fanout-w1")
    run_cli(C, ["fanout", wb_w1, "--outdir", fan1, "--cibil", MEMBERS["cibil"]])
    out.copy("cic/commercial/w1/full-NB12345671.tap", os.path.join(fan1, "Commercial-W1-09122026-NB12345671.tap"))
    # the incremental with a month-end header is refused by the oracle
    res["incremental_me"] = run_cli(C, ["incremental", wb_me, "--previous", prev, "--outdir", os.path.join(scratch, "inc-me"), "--cibil", MEMBERS["cibil"]])

    # the defective workbook, rendered and checked; then line-level defects made from its lines
    wb_d = os.path.join(scratch, "defective.xlsx")
    workbook(master, wb_d, ["", "", "29112026", "30112026", "ME"], defective_rows())
    out.json("cic/commercial/defective/input.json", raw_rows(C, wb_d))
    hd, order, recs, _ = C.read_workbook(wb_d)
    lines = C.render(hd, order, recs, MEMBERS["cibil"])
    cases = [("rendered", lines, MEMBERS["cibil"]), ("rendered-other-member", lines, MEMBERS["crif"])]
    good = C.render(*C.read_workbook(wb_me)[:3], MEMBERS["cibil"])
    cases += [
        ("empty", [], None),
        ("first-line-not-hd", good[1:], None),
        ("last-line-not-ts", good[:-1], None),
        ("ts-counts-wrong", good[:-1] + ["TS|9|9|"], None),
        ("unknown-segment", good[:2] + ["ZZ|1|2|"] + good[2:], None),
        ("no-closing-pipe", [good[0], good[1][:-1]] + good[2:], None),
        ("field-count", [good[0], good[1] + "EXTRA|"] + good[2:], None),
        ("hd-bad-dates", ["HD|NB12345671||3/12/2026|31112026|ME|"] + good[1:], None),
    ]
    out.json("cic/commercial/checks.json", [{"case": n, "errors": C.check_lines(l, m)[0], "lines": l, "member": m, "warnings": C.check_lines(l, m)[1]} for n, l, m in cases])
    # read_file's normalisation: a byte order mark, LF and CR line ends and blank lines
    raw = ("\ufeff" + "\n".join(good[:3]) + "\n\n\r" + "\r\n".join(good[3:]) + "\r\n").encode("utf-8")
    p = os.path.join(scratch, "read.txt")
    open(p, "wb").write(raw)
    out.json("cic/commercial/read-file.json", {"bytes": base64.b64encode(raw).decode("ascii"), "lines": C.read_file(p)})
    # the Excel sort of account keys
    keys = ["TL-0005", "1002", "201", "cc-0003", "CC-0004", "10", "9.5", "-3", "1e3", "abc", "ABD", "Abc", " 7 ", "1_000", "0x10", "B"]
    out.json("cic/commercial/excel-sort.json", {"keys": keys, "sorted": sorted(keys, key=C._excel_key)})
    # the cleaning map
    samples = ["a\u00a0b", "a\u200bb", "\ufeffa", "a\u2013b\u2014c", "\u2018a\u2019 \u201cb\u201d \u201fc", "a|b", "a\r\nb\nc\rd", "  padded  ", "caf\u00e9"]
    out.json("cic/commercial/clean.json", [{"in": s, "out": C._s(s)} for s in samples] + [{"in": cell(v), "out": C._s(v)} for v in (5, 5.0, 41.5, 250000.0, dt.datetime(2015, 6, 1))])
    return res


def run_cli(C, args):
    p = subprocess.run([sys.executable, "-I", C.__file__] + args, capture_output=True, text=True)
    return {"args": [os.path.basename(a) if os.path.sep in a else a for a in args], "exit": p.returncode,
            "stderr": p.stderr.strip().splitlines()[-1:] if p.stderr.strip() else []}


# ------------------------------------------------------------------ commercial field rules (cic_tools.norm)
def norm_cases(T):
    cases = []
    S = T.SPEC["commercial"]["segments"]

    def case(seg, values):
        v, f = T.norm("commercial", seg, values)
        cases.append({"findings": [list(x) for x in f], "in": [cell(x) for x in values], "out": v, "segment": seg})

    cr = [""] * 45
    cr[1:6] = ["TL0001", "", "31-03-2026", "41,20,500.50", "INR"]
    cr[6:11] = ["0100", "60", "03", "", "1,00,000.50"]
    cr[14:17] = ["0030", "2026-11-30", "2,500.49"]
    cr[17:22] = ["100.5", "101.5", "-0.5", "-1.5", "0123"]
    cr[25:27] = ["01", "30 Nov 2026"]
    cr[34] = "0"
    case("CR", ["CR"] + cr[1:])
    case("CR", ["CR", "", "", "not a date", "abc", "", "", "", "", "", 250000.0, "", "", "", "", "", "", 99.5, 100.5, 0.5, 1.5, 2.5])
    case("BS", ["BS", "HO1", "", "A | B ~ C ^ D\tE", "", "", dt.date(2015, 6, 1), "AAACI1234F", "", "", "", "", "11", "01", "01", "01111", "", "", "", "1,25,00,000.5", "2026", 42.0, "", "", "", "", ""])
    case("AS", ["AS", "01", "", "x" * 201, "", "", "PUNE", "", "27", 411001.0, "079"])
    case("GS", ["GS", "", "2", "", "", "", "", "Meena Patil", "01", "", "", "03-03-1978", "ABCPP5678M", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "27", "411001", "079", "", "", "", "0030", "5,00,000.5", "01-12-2026", ""])
    case("SS", ["SS", "", "INR", "001", "01", "31/03/26"])
    return cases


# ------------------------------------------------------------------ consumer
HALF_ROWS = [
    # fictitious rows whose amounts end in exactly fifty paise: half to even and half up differ on the first of each pair
    ['HU0001', 'Borrower', 'Nisha Rao', '04-04-1988', 'F', 'NRAPR1111H', '', '9820030303', '', '7 Lake View', 'Hyderabad', 'Telangana', '500001', 'Personal Loan', '01-02-2026', '05-11-2026', '', '1,00,000.50', '80,000.50', '0', '0', 'Standard', '', '', '4,600.50', '24', '15.125'],
    ['HU0002', 'Borrower', 'Omar Siddiqui', '11-11-1984', 'M', 'OSDPS2222J', '', '9820040404', '', '3 Fort Road', 'Kolkata', 'West Bengal', '700001', 'Gold Loan', '10-03-2026', '', '', '1,00,001.50', '80,001.50', '2,000.50', '35', 'SMA', '', '', '', '12', '17.375'],
]


# Fictitious rows that reach every validation rule and cleaning branch of the oracle (PR 3). Each row
# varies one thing from the first; the comment names the rule it reaches.
RULE_HEAD = ['Loan Account No', 'Role', 'Customer Name', 'Date of Birth', 'Gender', 'PAN', 'Passport', 'Voter ID', 'Driving Licence', 'Ration Card',
             'Aadhaar', 'CKYC', 'Mobile No', 'Telephone', 'Email', 'Address', 'Address Line 2', 'City', 'State', 'PIN Code', 'Address Category',
             'Product', 'Disbursement Date', 'Last Payment Date', 'Date Closed', 'Sanctioned Amount', 'Outstanding Balance', 'Overdue Amount', 'DPD',
             'Asset Classification', 'Status', 'Suit Filed', 'Written Off Amount', 'Written Off Principal', 'Settlement Amount', 'Collateral Value',
             'Collateral Type', 'EMI', 'Tenure', 'ROI', 'Payment Frequency', 'Actual Payment', 'Income', 'Occupation']
RULE_BASE = ['RL0001', 'Borrower', 'Asha Kulkarni', '01-01-1990', 'F', 'AKLPK1234A', '', '', '', '', '', '', '9876543210', '', 'asha@example.com',
             '1 Park Street', '', 'Pune', 'Maharashtra', '411001', '', 'Personal Loan', '01-01-2025', '01-11-2026', '', '100000', '50000', '0', '0',
             'Standard', '', '', '', '', '', '', '', '5000', '24', '12', 'Monthly', '5000', '600000', 'Salaried']


def rule_row(acct, **change):
    r = list(RULE_BASE)
    r[0] = acct
    for k, v in change.items():
        r[RULE_HEAD.index(k.replace('_', ' '))] = v
    return r


RULE_ROWS = [
    rule_row('RL0001'),                                                                  # a clean record
    rule_row('RL0002', Customer_Name='123 .'),                                           # name_missing
    rule_row('RL0003', **{'Date of Birth': '31-12-2026'}),                               # dob not before the date reported
    rule_row('RL0004', **{'Date of Birth': '31-02-1990'}),                               # dob not a date
    rule_row('RL0005', Gender='X'),                                                      # gender left blank, invalid
    rule_row('RL0006', PAN='', **{'Mobile No': ''}),                                     # no identifier, no telephone
    rule_row('RL0007', PAN=''),                                                          # the telephone alone
    rule_row('RL0008', PAN='AAACA1234B'),                                                # a company's PAN
    rule_row('RL0009', Aadhaar='1234 5678', CKYC='ck-123'),                              # UID not 12 digits; identifiers cleaned
    rule_row('RL0010', Passport='P' * 31, Voter_ID='abc/123', Driving_Licence='MH-12 2011', Ration_Card='R 1'),  # an identifier over 30
    rule_row('RL0011', **{'Mobile No': '12345', 'Telephone': '1111111'}),                # mobile invalid; telephone unusable
    rule_row('RL0012', Email='not-an-email'),                                            # e-mail invalid
    rule_row('RL0013', Address='', City=''),                                             # address missing
    rule_row('RL0014', State='Atlantis'),                                                # State not recognised
    rule_row('RL0015', **{'PIN Code': '4110'}),                                          # PIN not six digits
    rule_row('RL0016', **{'PIN Code': '110001'}),                                        # PIN of another State
    rule_row('RL0017' + '0' * 20),                                                       # account number over 25
    rule_row(''),                                                                        # account number missing
    rule_row('RL0019', Product='Spaceship'),                                             # product not recognised
    rule_row('RL0020', Role='9'),                                                        # ownership not in the catalogue
    rule_row('RL0021', **{'Disbursement Date': 'abc'}),                                  # date opened not a date
    rule_row('RL0022', **{'Disbursement Date': '01-12-2026'}),                           # date opened after the date reported
    rule_row('RL0023', **{'Date Closed': '01-12-2024', 'Outstanding Balance': '50000'}), # closed before opened; nil balance
    rule_row('RL0024', **{'Date Closed': '15-12-2026'}),                                 # closed after the date reported
    rule_row('RL0025', **{'Last Payment Date': '01-12-2024'}),                           # last payment before opened
    rule_row('RL0026', **{'Sanctioned Amount': '0'}),                                    # sanctioned missing
    rule_row('RL0027', **{'Outstanding Balance': 'abc'}),                                # balance not understood
    rule_row('RL0028', DPD='', **{'Asset Classification': ''}),                          # neither days past due nor asset class
    rule_row('RL0029', **{'Overdue Amount': '500'}),                                     # overdue without days past due
    rule_row('RL0030', DPD='30'),                                                        # days past due without overdue
    rule_row('RL0031', Product='Credit Card', **{'Overdue Amount': '500'}),              # a card: the pair rule does not apply
    rule_row('RL0032', **{'Asset Classification': '09'}),                                # asset class not in the catalogue
    rule_row('RL0033', Status='98'),                                                     # facility status not in the catalogue
    rule_row('RL0034', Status='Written Off'),                                            # written off without the amount
    rule_row('RL0035', Status='Settled', **{'Written Off Amount': '1,000'}),             # settled without the settlement amount
    rule_row('RL0036', **{'Collateral Value': '5,00,000'}),                              # collateral value without its type
    rule_row('RL0037', **{'Sanctioned Amount': '100000000000000000000'}),                # an amount over 20 digits
    rule_row('RL0038', **{'Date Closed': '20-11-2026', 'Overdue Amount': '700', 'DPD': '45'}),  # closed: nil overdue and days past due
    rule_row('RL0039', Role='Co-Applicant', Gender='female', **{'Customer Name': 'Dr. A.B. Rao S/O Late Shri K. Rao', 'Suit Filed': 'Yes'}),
    rule_row('RL0039', Role='Guarantor', Gender='T', **{'Customer Name': 'Shri Venkataramanan Subramaniam Iyengar Ramaswamy'}),
    rule_row('RL0039', Role='Joint', Gender='2', **{'Customer Name': 'Ravi Kumar'}),
    rule_row('rl 0040', Product='Two-Wheeler', State='UP', **{'PIN Code': '226001', 'Payment Frequency': 'Half-Yearly', 'Collateral Type': 'Gold',
             'Collateral Value': '₹ 1,000.50', 'Address Category': '1', 'Mobile No': '+91 98765 43210', 'Telephone': '022-2345 6789'}),
    rule_row('RL0041', Product='LAP', State='7', **{'PIN Code': '110001', 'Sanctioned Amount': 'Rs. 2,000', 'Outstanding Balance': 'INR 1,500.49',
             'Disbursement Date': '15-JANUARY-2026', 'Last Payment Date': '20261101', 'ROI': '12.345%', 'Address': 'Flat 12, Very Long Residency Name Tower B, Near Old Temple', 'Address Line 2': 'Sector 21 #4 (East)'}),
    rule_row('RL0042', Product='5', State='J&K', **{'PIN Code': '180001', 'Date of Birth': '1.6.79', 'Mobile No': '09876543210', 'ROI': '0.125', 'DPD': '1,250', 'Overdue Amount': '900', 'Asset Classification': 'Loss'}),
    rule_row('RL0043', Product='Business Loan Secured', Status='Post Write Off Settled', **{'Written Off Principal': '2000', 'Settlement Amount': '1500', 'ROI': 'abc', 'Suit Filed': 'Wilful Default'}),
    rule_row('RL0001'),                                                                  # the first row again: written once
]


def consumer(T, test_cic_path, out, scratch):
    import importlib.util
    spec = importlib.util.spec_from_file_location("test_cic_rows", test_cic_path)
    src = open(test_cic_path, encoding="utf-8").read()
    head_rows = src[src.index("HEAD = ["):src.index("raw = os.path.join")]
    ns = {}
    exec(head_rows, ns)
    HEAD, ROWS = ns["HEAD"], ns["ROWS"]
    res = {}
    for name, rows, when, per_line in (("test-cic", ROWS, dt.datetime(2026, 12, 3, 10, 15, 0), False),
                                       ("half-up", ROWS + HALF_ROWS, dt.datetime(2026, 12, 3, 10, 16, 30), False),
                                       ("record-per-line", ROWS, dt.datetime(2026, 12, 3, 10, 17, 0), True),
                                       ("rules", RULE_ROWS, dt.datetime(2026, 12, 3, 10, 18, 0), False)):
        raw = out.path("cic/consumer/%s/input.csv" % name)
        with open(raw, "w", newline="", encoding="utf-8-sig") as f:
            csv.writer(f).writerows([RULE_HEAD if name == "rules" else HEAD] + rows)
        d = os.path.join(scratch, "consumer-" + name)
        r = T.run_consumer(raw, "NB12345671", "ILLUSTRATIVE FIN", "30-11-2026", "ME", d, when=when, record_per_line=per_line)
        out.copy("cic/consumer/%s/%s" % (name, os.path.basename(r["file"])), r["file"])
        _, rows_ = T.read_table(raw)
        recs, log = T.clean_consumer(rows_, "NB12345671", T.d8("30-11-2026"))
        findings = []
        for rec in recs:
            for s, fld, msg in T.validate_consumer(rec, "30-11-2026"):
                findings.append([rec["row"], rec["account_no"], s, fld, msg])
        good = [x for x in recs if not any(s == "REJECT" for s, _, _ in T.validate_consumer(x, "30-11-2026"))]
        kept, dup = T.sort_dedupe(good)
        out.json("cic/consumer/%s/result.json" % name, {
            "corrections": [[str(c) if c is not None else None for c in x] for x in log],
            "duplicates": [[x["row"], x["account_no"]] for x in dup],
            "file": os.path.basename(r["file"]),
            "findings": findings,
            "records": [{k: v for k, v in x.items() if k != "findings"} for x in kept],
            "summary": {k: r[k] for k in ("read", "written", "rejected", "duplicates", "warnings", "corrections")},
        })
        res[name] = {k: r[k] for k in ("read", "written", "rejected", "duplicates")}
    # a file holding the records the writer rejects too, read back and checked as the oracle's `check` does
    _, rows_ = T.read_table(out.root + "/cic/consumer/test-cic/input.csv")
    recs, _ = T.clean_consumer(rows_, "NB12345671", T.d8("30-11-2026"))
    allrecs, _ = T.sort_dedupe(recs)
    text = T.consumer_file(allrecs, "NB12345671", "ILLUSTRATIVE FIN", "30-11-2026", "ME")
    p = out.path("cic/consumer/check/unchecked.txt")
    with open(p, "w", encoding="ascii", errors="replace", newline="") as f:
        f.write(text)
    head, back = T.parse_consumer(text)
    out.json("cic/consumer/check/findings.json", {"header": head, "findings": [[i, x.get("account_no", ""), s, fld, msg] for i, x in enumerate(back, 1) for s, fld, msg in T.validate_consumer(x, head["date_reported"])],
                                                   "records": len(back)})
    # the rules rows with the rejected ones, and two records the writer cannot make (an ID type and a
    # phone type outside the catalogues), written and read back as the oracle's `check` reads them
    _, rows_ = T.read_table(out.root + "/cic/consumer/rules/input.csv")
    recs, _ = T.clean_consumer(rows_, "NB12345671", T.d8("30-11-2026"))
    allrecs, _ = T.sort_dedupe(recs)
    odd = dict(allrecs[0])
    odd["account_no"] = "RL0099"
    odd["ids"] = [("07", "X1"), ("01", "AKLPK1234A")]
    odd["collateral_value"] = "100"
    text = T.consumer_file(allrecs + [odd], "NB12345671", "ILLUSTRATIVE FIN", "30-11-2026", "ME", record_per_line=True)
    p = out.path("cic/consumer/rules-check/unchecked.txt")
    with open(p, "w", encoding="ascii", errors="replace", newline="") as f:
        f.write(text)
    head, back = T.parse_consumer(text)
    out.json("cic/consumer/rules-check/findings.json", {"header": head, "findings": [[i, x.get("account_no", ""), s, fld, msg] for i, x in enumerate(back, 1) for s, fld, msg in T.validate_consumer(x, head["date_reported"])],
                                                         "records": len(back)})
    # the cleaning helpers, value by value
    helpers = {
        "amount": [[cell(v), neg, T.amount(v, neg)] for v, neg in [("1,25,000.49", False), ("\u20b9 5,000", False), (-12.6, True), ("x", False), ("100.50", False), ("101.50", False), ("-100.5", True), ("-100.5", False), (0.5, False), (1.5, False), (2.5, False), ("Rs. 1,000.5", False), ("INR 2,000.5", False), ("", False), ("12.345", False)]],
        "d8": [[cell(v), T.d8(v)] for v in ["31-03-2026", "2026-03-31", "31/3/26", "31 Mar 2026", dt.date(2026, 3, 31), "31032026", "31-02-2026", "abc", "20260331", "1.6.79", "15-JANUARY-2026", 46112, "2026-03-31T10:00:00"]],
        "clean_name": [[v, T.clean_name(v)] for v in ["Mr. Ramesh  K. Patel-2", "Smt. Lakshmi Devi", "M/S ABC TRADERS", "Ravi S/O Mohan", "Late Shri X.Y. Z"]],
        "phone": [[cell(v), T.phone(v)] for v in ["+91 98200-12345", "09820012345", 919820012345.0, "022-2345 6789"]],
        "state_code": [[v, T.state_code(v)] for v in ["Maharashtra", "odisha", "27", "7", "Atlantis", "UP", "Jammu & Kashmir", "Andaman & Nicobar Islands", "new delhi"]],
        "split_words": [[s, n, p, T.split_words(s, n, p)] for s, n, p in [("A" * 30 + " BB", 26, 5), ("ONE TWO THREE FOUR", 7, 2), ("", 26, 5)]],
        "tlv": [[t, v, T.tlv(t, v)] for t, v in [("01", "HAREN PATEL"), ("02", ""), ("03", "X" * 12)]],
        "header": T.consumer_header("NB12345671", "ILLUSTRATIVE FIN", "30-11-2026", "ME"),
    }
    out.json("cic/consumer/helpers.json", helpers)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pack")
    ap.add_argument("out")
    ap.add_argument("--rounding", choices=["half-up", "half-even"], default="half-up")
    ap.add_argument("--product-order", choices=["credit-card-first", "as-filed"], default="credit-card-first")
    a = ap.parse_args()
    sums = check_pack(a.pack)
    os.makedirs(a.out, exist_ok=True)
    scratch = tempfile.mkdtemp()
    copy = os.path.join(scratch, "oracle")
    os.makedirs(copy)
    copied = oracle_copy(a.pack, a.rounding, a.product_order, copy)
    # `-I` leaves the script's folder off sys.path, so the copy's folder is put first explicitly
    boot = "import runpy, sys; sys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')"
    t = subprocess.run([sys.executable, "-I", "-c", boot, copy, os.path.join(copy, "test_cic.py"), os.path.join(scratch, "test_cic")], capture_output=True, text=True, cwd=copy)
    sys.path.insert(0, copy)
    C = importlib.import_module("cic_commercial")
    T = importlib.import_module("cic_tools")
    out = Out(a.out)
    res = {"commercial": commercial(C, os.path.join(a.pack, MASTER), out, scratch)}
    out.json("cic/commercial/norm.json", norm_cases(T))
    res["consumer"] = consumer(T, os.path.join(copy, "test_cic.py"), out, scratch)
    out.json("cic/oracle.json", {
        "copy": copied, "pack": {n: sums["tools/" + n] for n in TOOLS} | {MASTER: sums[MASTER]}, "python": sys.version.split()[0],
        "product_order": a.product_order, "rounding": a.rounding, "runs": res, "test_cic": (t.stdout.strip().splitlines() or [""])[-1].split(" \u2013 ")[0] if t.returncode == 0 else "FAILED: " + (t.stdout + t.stderr).strip()[-200:],
    })
    out.sums()
    shutil.rmtree(scratch)
    print("written %d files to %s" % (len(out.files), a.out))


if __name__ == "__main__":
    main()

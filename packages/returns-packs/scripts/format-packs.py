"""Builds the format packs of @infrabyx/returns-packs from the owner's Returns Desk pack.

The Returns Desk pack (`docs/specs/returns-desk/` in FinbyxCl at 2fbe626 and ComplyCl at 311fedc,
identical) is read only and checked against its own SHA256SUMS first. The packs carry the field
lists, lengths, types and code lists of the Uniform Credit Reporting Format guides as the pack's
`tools/ucrf_spec.json` reads them (built by its make_spec.py from the guides), never the guides'
text: the guides are confidential to the credit information companies and their members.

    python3 -I packages/returns-packs/scripts/format-packs.py <pack folder> <Commercial-UCRF-3.11_16_Nov_26.pdf>

writes packages/returns-packs/src/packs/*.json and src/manifest.json. The manifest's SHA-256 of each
pack is the digest of its RFC 8785 canonical JSON, the hash @infrabyx/crypto's `canonicalDigest`
gives; src/packs.test.ts recomputes it, and @infrabyx/returns-kernel refuses a pack whose digest
differs (`pack_invalid`). A pack is never edited by hand: change this script and run it again.

The commercial packs' code lists (PR-FBX-101, R1-D-522) are read from the Commercial 3.11 guide as the CICs publish it
to their members (Experian's Bureau Membership page serves it), checked against its SHA-256 first, with `pdftotext
-layout` (poppler-utils): section 8's catalogues and the Guarantor Type values of GS field 3. Only the codes and their
labels are carried, each list with its section and the guide's digest, never the guide's text. Commercial 3.10's lists
are 3.11's with the changes the 3.11 guide's revision list names reversed, as Consumer 3.74's are (R1-D-409).
Hand-written packs (`rbi-wdld-358`) keep their manifest entries.
"""
import hashlib, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "src")
MASTER = "masters/Commercial Segment Workbook MASTER.xlsx"
CICS = ["cibil", "crif", "equifax", "experian"]
PACK_VERSION = "1.0.0"
COMMERCIAL_PACK_VERSION = "1.1.0"  # 1.1.0: the code lists (PR-FBX-101, R1-D-522)
GUIDE_311_FILE = "Commercial-UCRF-3.11_16_Nov_26.pdf"
GUIDE_311_SHA256 = "b17d7778bb3d57e9b28ff31cd061afd21a476aba5255be86728c8786adf2e648"
# Section 8's catalogues by number: the pack's name for each list and the fields that take it ("SEG.no"). Fields
# that differ between versions are in FIELDS_311_ONLY. Every field named here must exist in the pack, at least as long
# as the longest code (checked in commercial()).
CATALOGUES = {
    1: ("legal_constitution", ["BS.13"]),
    2: ("business_category", ["BS.14", "RS.6", "GS.4"]),
    3: ("industry_type", ["BS.15", "RS.7", "GS.5"]),
    4: ("location_type", ["AS.2"]),
    5: ("states", ["AS.9", "RS.31", "GS.29"]),
    6: ("relationship", ["RS.4"]),
    7: ("currency", ["CR.6", "SS.3"]),
    8: ("credit_type", ["CR.7"]),
    9: ("asset_class", ["CR.15"]),
    10: ("account_status", ["CR.26"]),
    11: ("suit_filed", ["CR.37"]),
    12: ("transaction_type", ["CR.42"]),
    13: ("security_type", ["SS.4"]),
    14: ("security_classification", ["SS.5"]),
    15: ("country", ["AS.11", "RS.33", "GS.31"]),
    16: ("security_coverage", ["CR.32"]),
    17: ("guarantee_coverage", ["CR.33"]),
    18: ("repayment_frequency", ["CR.9"]),
    19: ("assessment_agency", ["BS.24"]),
    20: ("dishonour_reason", ["CD.7"]),
}
# 3.11 renamed GS 35 "Fax Area Code" to "Guarantor Asset Classification / DPD" (its revision list).
FIELDS_311_ONLY = {"asset_class": ["GS.35"]}
# The changes the 3.11 guide's revision list (version 3.11, Oct 2026) names for the catalogues, reversed for 3.10.
REVERSED_311 = {
    "legal_constitution": {"remove": [], "add": {"85": "Self Help Group"}, "rename": {}},
    "relationship": {"remove": [], "add": {"55": "Individual Member of SHG"}, "rename": {"54": "Director - since resigned"}},
    "credit_type": {"remove": [], "add": {"9036": "Credit Exposures converted to debt/equity securities due to restructuring"}, "rename": {}},
    "account_status": {"remove": ["25", "26", "27", "28"], "add": {}, "rename": {}},
    "guarantor_type": {"remove": ["5", "6", "7", "8"], "add": {}, "rename": {}},
}
SCHEMA = "infrabyx.returns-packs.format/1"
SEGMENTS = ["HD", "BS", "AS", "RS", "CR", "GS", "SS", "CD", "TS"]
FLAGS = {"BS": 1, "AS": 2, "RS": 3, "CR": 4, "GS": 5, "SS": 6, "CD": 7}
# Commercial 3.10: 3.11's fields 1 to 37 of GS (field 38, the Udyam Registration Number, is new in 3.11; owner,
# R1-D-401 (3)(b)) with the renames FinbyxCl's reading of the 3.11 guide's revision list names (its build-order.md
# section 4, read 1 Dec 2026): CR 34 "Bank Remark Code", GS 35 "Fax Area Code" and GS 36 "Fax Number(s)". The two fax
# fields take the lengths of the same fields in RS (38 and 37). The 3.10 guide itself is not held: [VERIFY].
RENAMED_310 = {
    ("CR", 34): {"name": "Bank Remark Code"},
    ("GS", 35): {"name": "Fax Area Code", "type": "text", "max": 6, "required": False, "option": "Optional"},
    ("GS", 36): {"name": "Fax Number(s)", "type": "text", "max": 55, "required": False, "option": "Optional"},
}


# Consumer 3.74: the 3.75 pack with the changes of 3.75 reversed. The 3.75 guide's Document History (version 3.75,
# 22 Oct 2026; the guide as Experian's Bureau Membership page serves it, SHA-256 below, read 10 Dec 2026) lists only
# catalogue values: account type 83 and ownership indicators 6 and 7 and credit facility statuses 18 and 19 added;
# ownership indicator 2 and account types 40 to 43 removed. The labels restored are the history's own. The 3.74 guide
# itself is not held (owner, 10 Dec 2026): [VERIFY: an original 3.74 guide].
GUIDE_375_SHA256 = "857c17d8d7daa4a69ec60743a9886a8f1d2cb9a4f8f5b20fabacd66feb8731c7"
REVERSED_375 = {
    "account_types": {"remove": ["83"], "add": {"40": "Microfinance – Business Loan", "41": "Microfinance – Personal Loan",
                                               "42": "Microfinance – Housing Loan", "43": "Microfinance – Others"}},
    "ownership": {"remove": ["6", "7"], "add": {"2": "Authorized User (refers to supplementary card holder)"}},
    "facility_status": {"remove": ["18", "19"], "add": {}},
}


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def jcs_digest(value):
    """SHA-256 of the RFC 8785 canonical JSON. The packs hold only strings, integers, booleans, null, arrays and
    objects with ASCII keys, for which sorted keys, no spaces and UTF-8 text are exactly RFC 8785."""
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()


def check_pack(pack):
    sums = {}
    for line in open(os.path.join(pack, "SHA256SUMS"), encoding="utf-8"):
        if line.strip():
            h, name = line.rstrip("\n").split("  ", 1)
            sums[name.lstrip("./")] = h
    for name, h in sums.items():
        if sha(os.path.join(pack, name)) != h:
            sys.exit("%s does not match the pack's SHA256SUMS" % name)
    return sums


def field(f):
    t = f["type"].replace(" ", "").lower()
    out = {"max": f["max"], "name": f["name"], "no": f["no"], "option": f["option"], "required": f["required"],
           "type": {"text": "text", "numeric": "numeric", "date": "date"}[t]}
    assert isinstance(out["max"], int), f
    return out


def workbook_labels(pack):
    import openpyxl
    wb = openpyxl.load_workbook(os.path.join(pack, MASTER), read_only=True)
    labels = {}
    for seg in SEGMENTS[:-1]:
        head = [c for c in next(wb[seg].iter_rows(min_row=1, max_row=1, values_only=True))]
        i = next(k for k, h in enumerate(head) if h and str(h).lower().startswith("segment identif"))
        labels[seg] = [str(h).strip() for h in head[i:] if h is not None]
    return labels


def guide_text(pdf):
    if sha(pdf) != GUIDE_311_SHA256:
        sys.exit("%s is not the Commercial 3.11 guide the packs cite (SHA-256 %s)" % (pdf, GUIDE_311_SHA256))
    return subprocess.run(["pdftotext", "-layout", pdf, "-"], check=True, capture_output=True, text=True).stdout.split("\n")


def read_catalogues(lines):
    """Section 8 of the guide, list by list: {number: (title, {code: label}, notes)}. The tables are one or two columns
    (8.5 State, 8.7 Currency Code and 8.15 Country Code); a label that wraps continues on the next line in its column.
    A code the guide lists twice (XAF and XOF, once per country, and GBP) keeps its first label."""
    start = next(i for i, l in enumerate(lines) if re.match(r"^\s+8\s+Catalogues\s*$", l))
    end = next(i for i, l in enumerate(lines) if i > start and re.match(r"^\s+9\s+Appendix", l))
    secs, cur = {}, None
    for l in lines[start + 1:end]:
        m = re.match(r"^\s+8\.(\d+)\s+(\S.*?)\s*$", l)
        if m:
            cur = int(m.group(1)); secs[cur] = (m.group(2), []); continue
        if cur is not None and l.strip() and not re.search(r"Confidential\s+Page|^Commercial Repository - Uniform", l.strip()) \
                and not re.match(r"^\s*Code\s+(Description|Constitution|Relationship)", l):
            secs[cur][1].append(l)
    out = {}
    for no, (title, body) in secs.items():
        rows, notes, last, lastcol, in_note = {}, [], None, {0: None, 1: None}, False
        code_re = r"[A-Z]{3}" if no == 7 else r"\d{%d}" % len(body[0].split()[0])
        two_col = no in (5, 7, 15)
        for l in body:
            t = re.split(r"\s{2,}", l.strip())
            if t[0].startswith("Note") or (in_note and not re.fullmatch(code_re, t[0]) and t[0] != "1nnn"):
                in_note = True; notes.append(l.strip()); continue
            if no == 9 and t[0] == "1nnn":
                last = None; continue  # the days-past-due rule, carried as a range
            toks = [(m.start(), m.group(0)) for m in re.finditer(r"\S+(?: \S+)*", l)]
            if re.fullmatch(code_re, t[0]) and len(toks) >= 2:
                k = 0
                while k + 1 < len(toks) and re.fullmatch(code_re, toks[k][1]):
                    code, label, col = toks[k][1], toks[k + 1][1], 1 if toks[k][0] > 40 else 0
                    lastcol[col] = (code, code in rows)
                    rows.setdefault(code, label); last = code; k += 2
                assert k == len(toks), (no, l)
            elif two_col and len(toks) == 1 and lastcol[1 if toks[0][0] > 40 else 0]:
                code, dup = lastcol[1 if toks[0][0] > 40 else 0]
                if not dup: rows[code] += " " + toks[0][1]
            elif last and len(t) == 1 and not two_col:
                rows[last] += " " + t[0]
            else:
                sys.exit("8.%d: cannot read %r" % (no, l))
        out[no] = (title, rows, notes)
    assert sorted(out) == list(range(1, 21)), sorted(out)
    return out


def read_guarantor_types(lines):
    """GS field 3, Guarantor Type: its values are in the field's description ("1= Business Entity Registered in India")."""
    i = next(i for i, l in enumerate(lines) if re.match(r"^\s+3\.\s+Guarantor Type\s", l))
    col = lines[i].index("1=")  # the description column; the other columns' words ("Segment") are left out
    text = []
    for l in lines[i:]:
        if re.match(r"^\s+4\.\s", l): break
        text.append(l[col:].strip())
    vals = {m.group(1): re.sub(r"\s+", " ", m.group(2)).strip() for m in re.finditer(r"(\d)\s*=\s*(.*?)(?=\s\d\s*=|$)", " ".join(t for t in text if t))}
    assert sorted(vals) == [str(n) for n in range(1, 9)], vals
    return vals


def commercial_codes(lines, version):
    cats = read_catalogues(lines)
    codes = {}
    for no, (name, fields) in CATALOGUES.items():
        title, rows, notes = cats[no]
        entry = {"fields": fields + (FIELDS_311_ONLY.get(name, []) if version == "3.11" else []), "notes": notes,
                 "section": "8.%d" % no, "title": title, "values": dict(sorted(rows.items()))}
        codes[name] = entry
    codes["asset_class"]["ranges"] = [{"from": "1000", "to": "1999", "label": "Days past due: 1 followed by the number of days (1000 is 0 days, 1999 is 999 days or more)"}]
    codes["states"]["alsoAccepted"] = {"09": "Daman and Diu: the master combines it with 08 (Dadra and Nagar Haveli and Daman and Diu), and both 08 and 09 continue to be accepted (the guide's note)"}
    dup = [c for c in ("GBP", "XAF", "XOF") if c in codes["currency"]["values"]]
    codes["currency"]["notes"] = codes["currency"]["notes"] + ["The guide lists %s more than once (one label per country or name); the first label is kept." % ", ".join(dup)]
    codes["guarantor_type"] = {"fields": ["GS.3"], "notes": [], "section": "GS.3", "title": "Guarantor Type", "values": read_guarantor_types(lines)}
    if version == "3.10":
        for name, change in REVERSED_311.items():
            v = codes[name]["values"]
            for k in change["remove"]:
                assert k in v, (name, k); del v[k]
            for k, label in change["add"].items():
                assert k not in v, (name, k); v[k] = label
            for k, label in change["rename"].items():
                assert k in v, (name, k); v[k] = label
            codes[name]["values"] = dict(sorted(v.items()))
            codes[name]["notes"] = codes[name]["notes"] + ["3.10: the 3.11 guide's revision list for version 3.11 reversed (removed %s; restored %s; renamed back %s). [VERIFY: the 3.10 guide]" % (
                ", ".join(change["remove"]) or "none", ", ".join(change["add"]) or "none", ", ".join(change["rename"]) or "none")]
    return codes


def commercial(spec, sums, pack, version, guide):
    segs = {}
    labels = workbook_labels(pack) if version == "3.10" else None
    for s in SEGMENTS:
        fields = [field(f) for f in spec["segments"][s]]
        if version == "3.10":
            if s == "GS":
                fields = fields[:37]
            for f in fields:
                f.update(RENAMED_310.get((s, f["no"]), {}))
                if s in labels and f["no"] <= len(labels[s]):
                    f["workbookLabel"] = labels[s][f["no"] - 1]
        segs[s] = {"fields": fields}
        if s in FLAGS:
            segs[s]["flag"] = FLAGS[s]
    codes = commercial_codes(guide, version)
    for name, c in codes.items():
        longest = max(len(k) for k in list(c["values"]) + list(c.get("alsoAccepted", {})))
        for ref in c["fields"]:
            seg, no = ref.split(".")
            f = segs[seg]["fields"][int(no) - 1]
            assert f["no"] == int(no) and f["max"] >= longest, (version, name, ref, f)
    if version == "3.10":
        assert {s: len(v["fields"]) for s, v in segs.items()} == {"HD": 7, "BS": 27, "AS": 17, "RS": 39, "CR": 45, "GS": 37, "SS": 7, "CD": 8, "TS": 4}
    src = [{"file": "tools/ucrf_spec.json", "sha256": sums["tools/ucrf_spec.json"]}, {"file": GUIDE_311_FILE, "sha256": GUIDE_311_SHA256}]
    if version == "3.10":
        src += [{"file": MASTER, "sha256": sums[MASTER]}, {"file": "tools/cic_commercial.py", "sha256": sums["tools/cic_commercial.py"]}]
        citation = {
            "guide": "Uniform Credit Reporting Format - Commercial Repository, Version 3.10",
            "guideFile": None, "guideDate": None, "guideSha256": None,
            "basis": "The 3.10 guide is not held. The fields are those of version 3.11 as read from its guide (tools/ucrf_spec.json), GS without field 38, with the three renames the 3.11 guide's revision list names (CR 34, GS 35 and 36); the 399 filed and accepted 3.10 files and the commercial segment workbook (37 GS fields) agree on the counts. The code lists are 3.11's (section 8 and GS field 3 of the 3.11 guide, read by scripts/format-packs.py) with the catalogue changes of 3.11's revision list reversed (R1-D-522). [VERIFY: against the 3.10 guide]",
            "sources": src,
        }
        effective = {"cics": {c: {"from": None, "until": "2027-02-28"} for c in CICS},
                     "verify": "The last day of 3.10 at each CIC is the day before that CIC's 3.11 date, taken as 1 March 2027 until each CIC's circular to its members is read (owner, R1-D-401 (4)). [VERIFY]"}
        title = "Commercial UCRF 3.10"
    else:
        citation = {
            "guide": "Uniform Credit Reporting Format - Commercial Repository, Version 3.11, W.E.F March 2027",
            "guideFile": "Commercial-UCRF-3.11_16_Nov_26.pdf", "guideDate": "2026-11-16",
            "guideSha256": "b17d7778bb3d57e9b28ff31cd061afd21a476aba5255be86728c8786adf2e648",
            "basis": "Fields, types, lengths and options as the pack's make_spec.py read them from the guide (tools/ucrf_spec.json); the code lists from the guide's section 8 and GS field 3, read by scripts/format-packs.py (R1-D-522). The guide is cited, not filed: it is for the credit information companies and their members; only the codes and labels a member's file needs are carried.",
            "sources": src,
        }
        effective = {"cics": {c: {"from": "2027-03-01", "until": None} for c in CICS},
                     "verify": "The guide's cover gives March 2027 without a day; 1 March 2027 is taken at each CIC until its circular to its members is read (owner, R1-D-401 (4)). [VERIFY]"}
        title = "Commercial UCRF 3.11"
    return {
        "citation": citation, "codes": codes, "cycles": spec["cycles"], "delimiter": spec["delimiter"], "effective": effective,
        "fileExtensions": {"cibil": "tap", "crif": "txt", "equifax": "txt", "experian": "txt"},
        "formatVersion": version, "id": "ucrf-commercial-" + version, "kind": "commercial", "lineEnd": spec["line_end"],
        "packVersion": COMMERCIAL_PACK_VERSION, "schema": SCHEMA, "segmentOrder": SEGMENTS, "segments": segs, "title": title,
    }


def consumer(spec, sums):
    segs = {s: [{"fixed": bool(fx), "key": k, "max": mx, "tag": t} for t, k, mx, fx in f] for s, f in spec["segments"].items()}
    return {
        "citation": {
            "guide": "Uniform Credit Reporting Format - Consumer Repository, Version 3.75, W.E.F. March 01, 2027",
            "guideFile": "Updated-Consumer-UCRF_Version-3.75.pdf", "guideDate": "2026-11-16", "guideSha256": None,
            "basis": "Segments, tags, lengths and code lists as the pack's make_spec.py read them from the guide (tools/ucrf_spec.json). The guide is cited, not filed. The consumer writer is unproven for live use until each CIC accepts a test upload (owner, R1-D-401 (7)).",
            "sources": [{"file": "tools/ucrf_spec.json", "sha256": sums["tools/ucrf_spec.json"]}],
        },
        "codes": {k: spec[k] for k in ("account_types", "address_category", "asset_class", "facility_status", "id_types", "ownership", "phone_types", "states", "suit_filed")},
        "cycles": spec["cycles"],
        "effective": {"cics": {c: {"from": "2027-03-01", "until": None} for c in CICS}},
        "formatVersion": spec["version"], "headerLength": spec["header_length"], "id": "ucrf-consumer-" + spec["version"],
        "kind": "consumer", "packVersion": PACK_VERSION,
        "pinPrefix": {k: v for k, v in spec["pin_prefix"].items()},
        "schema": SCHEMA, "segmentOrder": list(spec["segments"].keys()), "segments": segs,
        "title": "Consumer UCRF " + spec["version"],
    }


def consumer_374(c375):
    """Consumer 3.74 from the 3.75 pack: the same segments, tags, lengths and header, the catalogues as before 3.75."""
    p = json.loads(json.dumps(c375))
    for name, change in REVERSED_375.items():
        codes = p["codes"][name]
        for k in change["remove"]:
            assert k in codes, (name, k)
            del codes[k]
        for k, label in change["add"].items():
            assert k not in codes, (name, k)
            codes[k] = label
    p["citation"] = {
        "guide": "Uniform Credit Reporting Format - Consumer Repository, Version 3.74",
        "guideFile": None, "guideDate": "2026-02-04", "guideSha256": None,
        "basis": "The 3.74 guide is not held. Derived from Consumer 3.75 (tools/ucrf_spec.json) with the changes the 3.75 guide's Document History lists for version 3.75 (22 Oct 2026) reversed; it lists only catalogue values: account type 83, ownership indicators 6 and 7 and credit facility statuses 18 and 19 removed here, ownership indicator 2 and account types 40 to 43 restored with the history's labels. Segments, tags, lengths and the header are those of 3.75. The 3.74 date is that history's (4 Feb 2026). The consumer writer is unproven for live use until each CIC accepts a test upload (owner, R1-D-401 (7)). [VERIFY: an original 3.74 guide]",
        "sources": c375["citation"]["sources"] + [{"file": "Updated-Consumer-UCRF_Version-3.75.pdf", "sha256": GUIDE_375_SHA256}],
    }
    p["effective"] = {"cics": {c: {"from": None, "until": "2027-02-28"} for c in CICS},
                      "verify": "3.74 is in force until the day before 3.75, which the 3.75 guide's cover makes effective from 1 March 2027; the day 3.74 took effect at each CIC is not held. [VERIFY]"}
    p["formatVersion"] = "3.74"
    p["id"] = "ucrf-consumer-3.74"
    p["title"] = "Consumer UCRF 3.74"
    return p


def main():
    pack, guide = sys.argv[1], guide_text(sys.argv[2])
    sums = check_pack(pack)
    spec = json.load(open(os.path.join(pack, "tools", "ucrf_spec.json"), encoding="utf-8"))
    assert spec["commercial"]["version"] == "3.11" and spec["consumer"]["version"] == "3.75"
    c375 = consumer(spec["consumer"], sums)
    packs = [commercial(spec["commercial"], sums, pack, "3.10", guide), commercial(spec["commercial"], sums, pack, "3.11", guide), consumer_374(c375), c375]
    os.makedirs(os.path.join(OUT, "packs"), exist_ok=True)
    manifest = {"packs": [], "schema": "infrabyx.returns-packs.manifest/1"}
    generated = {p["id"] for p in packs}
    old = json.load(open(os.path.join(OUT, "manifest.json"), encoding="utf-8"))["packs"]
    for p in packs:
        name = p["id"] + ".json"
        with open(os.path.join(OUT, "packs", name), "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(p, indent=2, ensure_ascii=False, sort_keys=True) + "\n")
        manifest["packs"].append({"file": "packs/" + name, "id": p["id"], "packVersion": p["packVersion"], "sha256": jcs_digest(p)})
    manifest["packs"] += [m for m in old if m["id"] not in generated]
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print("\n".join("%s  %s" % (m["sha256"], m["id"]) for m in manifest["packs"]))


if __name__ == "__main__":
    main()

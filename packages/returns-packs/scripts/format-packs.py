"""Builds the format packs of @infrabyx/returns-packs from the owner's Returns Desk pack.

The Returns Desk pack (`docs/specs/returns-desk/` in FinbyxCl at 2fbe626 and ComplyCl at 311fedc,
identical) is read only and checked against its own SHA256SUMS first. The packs carry the field
lists, lengths, types and code lists of the Uniform Credit Reporting Format guides as the pack's
`tools/ucrf_spec.json` reads them (built by its make_spec.py from the guides), never the guides'
text: the guides are confidential to the credit information companies and their members.

    python3 -I packages/returns-packs/scripts/format-packs.py <pack folder>

writes packages/returns-packs/src/packs/*.json and src/manifest.json. The manifest's SHA-256 of each
pack is the digest of its RFC 8785 canonical JSON, the hash @infrabyx/crypto's `canonicalDigest`
gives; src/packs.test.ts recomputes it, and @infrabyx/returns-kernel refuses a pack whose digest
differs (`pack_invalid`). A pack is never edited by hand: change this script and run it again.
"""
import hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "src")
MASTER = "masters/Commercial Segment Workbook MASTER.xlsx"
CICS = ["cibil", "crif", "equifax", "experian"]
PACK_VERSION = "1.0.0"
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


def commercial(spec, sums, pack, version):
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
    if version == "3.10":
        assert {s: len(v["fields"]) for s, v in segs.items()} == {"HD": 7, "BS": 27, "AS": 17, "RS": 39, "CR": 45, "GS": 37, "SS": 7, "CD": 8, "TS": 4}
    src = [{"file": "tools/ucrf_spec.json", "sha256": sums["tools/ucrf_spec.json"]}]
    if version == "3.10":
        src += [{"file": MASTER, "sha256": sums[MASTER]}, {"file": "tools/cic_commercial.py", "sha256": sums["tools/cic_commercial.py"]}]
        citation = {
            "guide": "Uniform Credit Reporting Format - Commercial Repository, Version 3.10",
            "guideFile": None, "guideDate": None, "guideSha256": None,
            "basis": "The 3.10 guide is not held. The fields are those of version 3.11 as read from its guide (tools/ucrf_spec.json), GS without field 38, with the three renames the 3.11 guide's revision list names (CR 34, GS 35 and 36); the 399 filed and accepted 3.10 files and the commercial segment workbook (37 GS fields) agree on the counts. [VERIFY: against the 3.10 guide]",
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
            "basis": "Fields, types, lengths and options as the pack's make_spec.py read them from the guide (tools/ucrf_spec.json). The guide is cited, not filed: it is confidential to the credit information companies and their members.",
            "sources": src,
        }
        effective = {"cics": {c: {"from": "2027-03-01", "until": None} for c in CICS},
                     "verify": "The guide's cover gives March 2027 without a day; 1 March 2027 is taken at each CIC until its circular to its members is read (owner, R1-D-401 (4)). [VERIFY]"}
        title = "Commercial UCRF 3.11"
    return {
        "citation": citation, "cycles": spec["cycles"], "delimiter": spec["delimiter"], "effective": effective,
        "fileExtensions": {"cibil": "tap", "crif": "txt", "equifax": "txt", "experian": "txt"},
        "formatVersion": version, "id": "ucrf-commercial-" + version, "kind": "commercial", "lineEnd": spec["line_end"],
        "packVersion": PACK_VERSION, "schema": SCHEMA, "segmentOrder": SEGMENTS, "segments": segs, "title": title,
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
    pack = sys.argv[1]
    sums = check_pack(pack)
    spec = json.load(open(os.path.join(pack, "tools", "ucrf_spec.json"), encoding="utf-8"))
    assert spec["commercial"]["version"] == "3.11" and spec["consumer"]["version"] == "3.75"
    c375 = consumer(spec["consumer"], sums)
    packs = [commercial(spec["commercial"], sums, pack, "3.10"), commercial(spec["commercial"], sums, pack, "3.11"), consumer_374(c375), c375]
    os.makedirs(os.path.join(OUT, "packs"), exist_ok=True)
    manifest = {"packs": [], "schema": "infrabyx.returns-packs.manifest/1"}
    for p in packs:
        name = p["id"] + ".json"
        with open(os.path.join(OUT, "packs", name), "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(p, indent=2, ensure_ascii=False, sort_keys=True) + "\n")
        manifest["packs"].append({"file": "packs/" + name, "id": p["id"], "packVersion": p["packVersion"], "sha256": jcs_digest(p)})
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print("\n".join("%s  %s" % (m["sha256"], m["id"]) for m in manifest["packs"]))


if __name__ == "__main__":
    main()

# Fonts embedded by `toPdf`

The last section is about `InfrabyxPaperSans-*`, which has a licence file of its own.

Noto Sans and Noto Serif (each Regular, Bold, Italic, Bold Italic) and Noto Sans Math (Regular, the Arrows block only), © 2022 The Noto Project Authors, under the SIL Open Font License 1.1 (`OFL.txt`). Subset once for the platform's PDF writer (OWNER-QUESTIONS #117, R1-D-96); no font is fetched at run time.

| File                              | Upstream file (unhinted TTF) | Upstream SHA-256                                                   | Subset SHA-256                                                     |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `NotoSans-Regular.subset.ttf`     | `NotoSans-Regular.ttf`       | `f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8` | `e613e1ed885616d109765e5abf853888e525a92580466096bba94c39290fd9b2` |
| `NotoSans-Bold.subset.ttf`        | `NotoSans-Bold.ttf`          | `87cb2d84472a7d66da659ee47b6cdb9552326e8c128245231f191b6ac72529d9` | `d85e5f833e8db48124d7e84fc77e4d32722aa62821dd5d26d5fb72315407542d` |
| `NotoSans-Italic.subset.ttf`      | `NotoSans-Italic.ttf`        | `678288f868807d4d64a6f3b51466871d117d915780381ce9d0ed4b3bcbd06d37` | `67abd0e133087532a997ca08453afd8256b6757090d8fca0e85f33267fe3c9ac` |
| `NotoSans-BoldItalic.subset.ttf`  | `NotoSans-BoldItalic.ttf`    | `3d367743f371f28671d2764e911a53d7c20ec9b6aa8791d059e7090389fc52a5` | `10352e91b18d741a17122425a76e40b39376c613c3150cb0297551f7569ce9be` |
| `NotoSansMath-Regular.subset.ttf` | `NotoSansMath-Regular.ttf`   | `b127e84699212b6b2ef50aff58e0ebebeec04ffe6db1b9eb9e209c8c3d97b4aa` | `9cd374f6f8b6581ba2bc70e040349962df7e7960cbaef63152503609e908d74c` |
| `NotoSerif-Regular.subset.ttf`    | `NotoSerif-Regular.ttf`      | `a15cfbbc1539d707115111d672d590a3d70d4f74b4c0a315956da20ae19a14e1` | `706157ba3298445638ec4c79dea76ba50cc3e59611b0bc01ac66bd6a31ff139b` |
| `NotoSerif-Bold.subset.ttf`       | `NotoSerif-Bold.ttf`         | `24ad531e6b05ddad8c3d89572d2c93eb86a6b74e652ce7ee3c3e171de68e84c3` | `bed050e331bb786a182812e84770b0d531428a32ed16916f6114f2477e170062` |
| `NotoSerif-Italic.subset.ttf`     | `NotoSerif-Italic.ttf`       | `c4b3c971741ecdb40f5a443bce754e8fe91efe761b6ea10c92be7c3597cdadc4` | `2de4e27c3bd1d3405b8db5435b7d4d6d93ce4070ab0b6ef8e952581ade3a235a` |
| `NotoSerif-BoldItalic.subset.ttf` | `NotoSerif-BoldItalic.ttf`   | `1bc4f86502eaa368718f6192bee022ea9a703d5af1c18b7d291212657b63074a` | `ebc09584be053e6ef936a623225525800de2a8037546ece9b12cdf1fba75a21c` |

**Source.** `https://raw.githubusercontent.com/notofonts/notofonts.github.io/main/fonts/NotoSans/unhinted/ttf/<file>` (Noto Sans Math: `fonts/NotoSansMath/unhinted/ttf/<file>`) at commit `ac9cdcd317b3c34c7578f609189c963c7eeff3c5` (5 Nov 2026); `OFL.txt` from `notofonts/latin-greek-cyrillic`.

**Subset.** fontTools 4.55.3 `pyftsubset <file> --unicodes="U+0020-007E,U+00A0-017F,U+0192,U+02C6,U+02DC,U+2013,U+2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2039,U+203A,U+20AC,U+20B9,U+2122,U+2212" --no-hinting --layout-features='' --drop-tables+=GSUB,GPOS,GDEF,DSIG,STAT,MVAR,HVAR,fvar,gvar --name-IDs='*' --name-legacy --name-languages='*' --notdef-outline`: Basic Latin, Latin-1, Latin Extended-A, the WinAnsi punctuation, the euro and the **rupee sign (U+20B9)**, and the minus sign. No layout tables, so no shaping: Indic scripts go through DOCGEN (guide §7ay).

**Arrows fallback (PR-LDC-36, R1-D-129).** Noto Sans lacks the Arrows block, so `toPdf` falls back glyph by glyph to Noto Sans Math for U+2190 to U+21FF only, embedded only when a document uses an arrow. Same commit as above (its Noto Sans Regular matches the SHA-256 recorded here); fontTools 4.55.3 `pyftsubset NotoSansMath-Regular.ttf --unicodes="U+2190-21FF" --no-hinting --layout-features='' --drop-tables+=GSUB,GPOS,GDEF,DSIG,STAT,MVAR,HVAR,fvar,gvar,MATH --name-IDs='*' --name-legacy --name-languages='*' --notdef-outline` (two runs gave the same bytes). There is one style: an arrow in bold or italic text is drawn upright and regular.

**With serifs (PR-LD-43, R1-D-665).** Noto Serif from `fonts/NotoSerif/unhinted/ttf/<file>` at the same commit, subset with the same command. Embedded only when a paper's look asks for it; arrows come from Noto Sans Math there too.

**The drawing of IBM Plex Sans (`face: "plex"`; PR-LDC-90, owner's answer #383, R1-D-698).** Copyright © 2017 IBM Corp. with Reserved Font Name "Plex", under the SIL Open Font License 1.1 (`OFL-IBM-Plex.txt`, IBM's own file). The licence keeps the name "Plex" for the unchanged font, and a subset is a changed one, so the four files are called **Infrabyx Paper Sans**; IBM's copyright, the designers and the licence stay in each file. IBM has no part in this version. Do not give it IBM's name again.

| File                                      | Upstream file (`fonts/complete/woff2`) | Upstream SHA-256                                                   | Subset SHA-256                                                     |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `InfrabyxPaperSans-Regular.subset.ttf`    | `IBMPlexSans-Regular.woff2`            | `78efbe80177406a1b80d5925e706e3366290bf0d5309d7b0bd2d7f0d607f3c4c` | `01a7d5a0d63bb7508e1d17dd298bb32050d92bda7c2de9287045ec893eddc5ab` |
| `InfrabyxPaperSans-Bold.subset.ttf`       | `IBMPlexSans-Bold.woff2`               | `0ee7512b5d3b040fe7c0b874df0965b357777d3929f627dfea202ff63834d05d` | `e3246593e3524d03f1680ec57d7a9186dba1d2e9a559a308446d5ed3cad5dab7` |
| `InfrabyxPaperSans-Italic.subset.ttf`     | `IBMPlexSans-Italic.woff2`             | `5eeffbe5e6de923ce1ae2d1fa4d3986cfeb2433770b3cb44ad31fdbaf6443c62` | `5a3a6ee22ac23828c2d437dfd6547483b8a4d41a2761b543446002683679a280` |
| `InfrabyxPaperSans-BoldItalic.subset.ttf` | `IBMPlexSans-BoldItalic.woff2`         | `f11be43336b2d6839531d0aba53e384a6a0fc9f447b5cd8d77a9d4c5bb89e88f` | `82bfb79c55eca220e50570a4e234faa58cd028309b418ba1ffbe07c91335174f` |

**Source.** The npm package `@ibm/plex-sans` 2.0.0 (18 Nov 2026), integrity `sha512-iGvuyYd1nBw5ojlspC+uMKvQNd1rlbPR4LX9bzn6KsnXULPemANYmHyZPlrDGDBWaJb84crU/A4rNoH5dl3/Wg==`. It holds every letter of the list above, the **rupee sign (U+20B9)** too, in all four styles. fontTools 4.55.3 with `python make.py <folder of the woff2 files> <out>`; two runs gave the same bytes:

```python
import hashlib, sys
from fontTools import subset
from fontTools.ttLib import TTFont

UNICODES = "U+0020-007E,U+00A0-017F,U+0192,U+02C6,U+02DC,U+2013,U+2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2039,U+203A,U+20AC,U+20B9,U+2122,U+2212"
FAMILY, PS = "Infrabyx Paper Sans", "InfrabyxPaperSans"
for style in ("Regular", "Bold", "Italic", "BoldItalic"):
    out = f"{sys.argv[2]}/{PS}-{style}.subset.ttf"
    subset.main([
        f"{sys.argv[1]}/IBMPlexSans-{style}.woff2", f"--unicodes={UNICODES}", "--no-hinting",
        "--layout-features=", "--drop-tables+=GSUB,GPOS,GDEF,DSIG,STAT,MVAR,HVAR,fvar,gvar",
        "--name-IDs=0,1,2,3,4,5,6,8,9,13,14", "--name-legacy", "--name-languages=*",
        "--notdef-outline", f"--output-file={out}",
    ])
    f = TTFont(out, recalcTimestamp=False)
    words = {"BoldItalic": "Bold Italic"}.get(style, style)
    full = FAMILY if style == "Regular" else f"{FAMILY} {words}"
    said = {
        1: FAMILY, 2: words, 3: f"3.006;IFBX;{PS}-{style}", 4: full, 6: f"{PS}-{style}",
        10: "Modified by Infrabyx: fewer letters, no hinting, another name.",
    }
    for platform in ((1, 0, 0), (3, 1, 0x409)):
        for name_id, text in said.items():
            f["name"].setName(text, name_id, *platform)
    f.flavor = None
    f.save(out)
    b = open(out, "rb").read()
    print(f"{PS}-{style}.subset.ttf", len(b), hashlib.sha256(b).hexdigest())
```

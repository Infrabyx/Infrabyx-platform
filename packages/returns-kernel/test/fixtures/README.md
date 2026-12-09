# Golden fixtures of `@infrabyx/returns-kernel` (CIC files)

These files are the outputs of the owner's Returns Desk oracle, run once, outside CI, on fictitious
data only (plan `docs/phases/R1-returns-kernel-plan.md` §3.4; owner's answers R1-D-401). They are
never edited by hand: each file matches `SHA256SUMS`, and `src/fixtures.test.ts` fails if one is
changed, added or removed. To change one, change `scripts/cic-fixtures.py` and run it again.

## The oracle and the two changes

The oracle is the Returns Desk pack `docs/specs/returns-desk/` (FinbyxCl at `2fbe626` and ComplyCl
at `311fedc`; identical; all 53 files match its `SHA256SUMS`). It is read only and is not copied
into this public repository. The script copies `tools/cic_commercial.py`, `tools/cic_tools.py`,
`tools/ucrf_spec.json` and `tools/test_cic.py` to a scratch folder and, for these fixtures, makes
two changes to `cic_tools.py`, each checked to apply exactly once:

1. One line of `cic_tools.amount` (owner, 9 Dec 2026, R1-D-401 (2): amounts round **half up** to
   the whole rupee, `[VERIFY: the guides' rule]`; `--rounding half-up`, the default):

   ```diff
   -    n = int(round(n))
   +    n = int(__import__('decimal').Decimal(str(n)).to_integral_value(rounding='ROUND_HALF_UP'))
   ```

2. `('CREDIT CARD', '10')` moves from after `('CAR', '01')` to the head of `cic_tools.PRODUCT`
   (owner, 9 Dec 2026, #256 (b), R1-D-408: as filed, the product text "Credit Card" contains "CAR"
   and is written as account type 01, an auto loan; `--product-order credit-card-first`, the
   default). The kernel's own list has the same order.

| File                          | SHA-256 in the pack (as filed)                                     | SHA-256 of the copy that wrote these fixtures                      |
| ----------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `tools/cic_tools.py`          | `5d7f9f5106cf1717b80be0a860efb26dc3d32f2069ad57ac6461b1617d7aa63e` | `741f3f027073314f39975d00a49ff23c1a44d498e6bbec302a13de58f409d6f5` |
| `tools/cic_commercial.py`     | `494c9feb25f83925e91d5efc36a657ee8561541974110a22312219d559645f31` | the same (it rounds nothing)                                       |
| `tools/ucrf_spec.json`        | `c99bcef4589aa880f33734142aae104748c2a4df179c2d1e1f419365f878240d` | the same                                                           |
| `tools/test_cic.py`           | `72f741c86d02577f1beefc9c9e345f99a8e71b0ab95212f53db618fa3f59e8f8` | the same                                                           |
| `masters/Commercial … MASTER` | `390713c54b2b9e7f4ac3bc38e03a0813595b11a429db25b9dcb1d3573ca91a0c` | read, not copied                                                   |

With the rounding change alone (the 1.0.0 fixtures) the copy's `cic_tools.py` was `a283433a…`. The
oracle's own tests (`test_cic.py`, 35 checks) pass on every copy: none of their amounts ends in
exactly fifty paise, and none of their products names a credit card. `cic/oracle.json` records the hashes, the Python version (3.13.18, openpyxl
3.1.5), each command's arguments and exit code, and the test result.

## Commands

From the repository root, with the pack folder at `<pack>`:

```sh
python3 -I packages/returns-kernel/scripts/cic-fixtures.py <pack> packages/returns-kernel/test/fixtures
python3 -I packages/returns-kernel/scripts/cic-fixtures.py <pack> <scratch> --product-order as-filed
python3 -I packages/returns-kernel/scripts/cic-fixtures.py <pack> <scratch> --rounding half-even --product-order as-filed
```

The first wrote these files; the second and third wrote the comparison sets below (the third is the
unchanged oracle). All are reproducible: a second run gives the same `SHA256SUMS`. Inside, the script runs the oracle's own
command line where it has one (`cic_commercial.py build`, `fanout`, `incremental`) and its functions
where it has none (`check_lines`, `read_file`, `_excel_key`, `_s`, `cic_tools.norm`,
`run_consumer`, `clean_consumer`, `validate_consumer`, `parse_consumer`, the cleaning helpers).

## What the files hold

| Folder or file                             | From                                                                                                                                       | Used by                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `cic/commercial/me/`                       | The month-end workbook (30 Nov 2026): its raw cells (`input.json`), the CIBIL `build`, the four-CIC `fanout` and each file's `check`       | PR 2: writer, fan-out, checker                   |
| `cic/commercial/w1/`                       | The W1 workbook (9 Dec 2026): `incremental` against the month-end CIBIL file, the four files, the reasons CSV and `reasons.json`, the full file | PR 2: incremental (a), (b), (c), (d) and missing |
| `cic/commercial/defective/`, `checks.json` | A workbook every check can fault, rendered and checked; line-level defects made from a good file                                          | PR 2: checker                                    |
| `cic/commercial/read-file.json`            | `read_file` over a byte order mark, LF and CR line ends and blank lines                                                                    | PR 2: reading a file                             |
| `cic/commercial/excel-sort.json`           | `_excel_key` over numbers, text and Python float forms                                                                                     | PR 2: the sort                                   |
| `cic/commercial/clean.json`                | `_s`, the cleaning map, over each character it replaces and over numbers and dates                                                         | PR 2: cleaning                                   |
| `cic/commercial/norm.json`                 | `cic_tools.norm` (dates, whole-rupee amounts, text) on Commercial 3.11 fields                                                              | PR 2: named fields                               |
| `cic/consumer/test-cic/`                   | `run_consumer` on `test_cic.py`'s twelve rows, created 3 Dec 2026 10:15:00                                                                 | PR 3: consumer writer                            |
| `cic/consumer/half-up/`                    | The same rows and two more whose amounts end in fifty paise                                                                                | PR 3: rounding                                   |
| `cic/consumer/record-per-line/`            | The `record_per_line` file                                                                                                                 | PR 3                                             |
| `cic/consumer/check/`                      | A file holding the rejected records too, read back and validated as the oracle's `check` does                                              | PR 3: consumer checker                           |
| `cic/consumer/rules/`                      | `run_consumer` on 46 fictitious rows (accounts RL0001 to RL0043; RL0039 three times, as co-applicant, guarantor and joint holder; RL0001 twice), built so that every validation rule and cleaning step fires, created 3 Dec 2026 10:18:00 | PR 3: every consumer rule, by code and position |
| `cic/consumer/rules-check/`                | Every rules row, the rejected ones too, plus one with an unknown ID type, written one record per line (`unchecked.txt`) and validated as the oracle's `check` does (`findings.json`) | PR 3: consumer checker, every rule |
| `cic/consumer/helpers.json`                | The cleaning helpers (`amount`, `d8`, `clean_name`, `phone`, `state_code`, `split_words`, `tlv`, the header)                               | PR 3                                             |

Workbook cells are written as JSON: text as a string, a number as `{"n": "<Python repr>"}`, a date
as `{"d": "<ISO date>"}`, an empty cell as `null`. The script checks that the oracle's own cleaning
of these cells gives exactly what its `read_workbook` reads.

The member IDs (`NB12345671`, `HM00012345`, `EQ00012345`, `EX00012345`) and every name, PAN,
address and amount are fictitious.

## Outputs the credit-card-first change alters (1.0.1; #256 (b), R1-D-408)

Compared with the copy that changes only the rounding (`--product-order as-filed`, the 1.0.0
fixtures), these five outputs differ; every other file is byte-identical in both sets. One row
changes: RL0031, the rules set's "Credit Card" row (₹500 overdue, 0 days past due). As filed it was
account type 01, so the overdue-without-DPD rule rejected it; as a card (10) that rule does not
apply, as the row was meant to show, and it is written. No commercial file changes: the commercial
tools take no product text.

| File                                                 | As filed ("CAR" first)                                             | Credit card first (these fixtures)                                 | What changes                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `cic/consumer/rules/NB12345671-03122026-101800.txt`  | `d85568cb7d3f0cc6a70d3347e3f0a2010657f61c2aa1a192d703f698cb44ae15` | `b1a9d816fcfac26710c4e6b64f098a88ce3317e2492313590099c3a42e6be633` | RL0031 is written, with account type 10 (25 records, not 24)                                       |
| `cic/consumer/rules/result.json`                     | `e345c9f1eadfc6e1bc70c259f1ae397ea2317b61bc81578686f4985c741678a8` | `4539a48060e6498fa45f41dafdb8970e81c0d99194704b44cf640210d5220b6e` | RL0031's account type 10; its `Days past due` rejection gone; written 25, rejected 20 (were 24, 21) |
| `cic/consumer/rules-check/unchecked.txt`             | `077e9794c60146d77ded431562530b611c163ece52905aec05f31ae30b363eb6` | `f4e492b54f13ff8ece60f07b15b0701019bc1084977f40727c5869fd2f1a2dea` | RL0031's account type `0201` becomes `0210`                                                        |
| `cic/consumer/rules-check/findings.json`             | `6afc849a8a146890ddb98d52af0ad389d1b1ceadc22f59228436a9331aec7946` | `df8e770b08240b7632a666061c71a36ea297a29520884e31da75f7f58a60cd6b` | The check no longer reports record 31's `Days past due` (`dpd_zero_with_overdue`; record 29 still does) |
| `cic/oracle.json`                                    | `d5ca9a25696eb684e3e51e3214284ae5b91e9add2a4e82a0e9634d667bbd09c2` | `bb6134e24f35682ca89d5fb6d0427e2691e03a7f7708ea78aae4cfc5c4c6ea3b` | `product_order`, the copy's `cic_tools.py` hash and the consumer counts                            |

## Outputs the half-up change alters

Both sets with the product order as filed. Compared with the unchanged oracle (half to even), these
eight outputs differ; every other file is byte-identical in both sets. No commercial upload file changes: `cic_commercial.py` writes the
workbook's amounts as they are and rounds nothing.

| File                                                  | Half to even (pack as filed)                                       | Half up (these fixtures)                                           | What changes                                                                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cic/commercial/norm.json`                            | `e6b56c56f159b6f7252527a1d2ce64111572a695b356e78f504c2c6ba9aa0f36` | `2ac7a4ffb3bcea2d6c1efb32065ead46e4b22c73e7f3b8f310ade865485f01bf` | 41,20,500.50 gives 4120501 (not 4120500); 1,00,000.50 gives 100001; 100.5 gives 101; -0.5 gives -1 (not 0); 0.5, 1.5, 2.5 give 1, 2, 3 (not 0, 2, 2); 1,25,00,000.5 and 5,00,000.5 round up |
| `cic/consumer/half-up/NB12345671-03122026-101630.txt` | `5506c9989a062e4cce272413486ca928ef72efd060880bba2fab1c229d6eea36` | `58e3758f94ed9049ef21dcd6105991f99274675cd28f5965c8ee97dbfdc245d3` | HU0001: sanctioned 100001, balance 80001, EMI 4601 (were 100000, 80000, 4600); HU0002: overdue 2001 (was 2000)                                                              |
| `cic/consumer/half-up/result.json`                    | `25f41a195c84353ba5cde43a0910ba8809ce8ddb4d55483569a2139a7ed68b1c` | `8a22d6c8102329ee7909c432e9e3e97dbf0da7468dac2599b4d97acaa7f6a663` | The same records and their corrections log                                                                                                                                 |
| `cic/consumer/helpers.json`                           | `5975188cb6717e9c1b144aecbd075f69099f0360fe756f2b7b85eb4d2db866b7` | `1c876046f2d8fa96444944cd334093f341f6047db970ae6554c6828c3954f65d` | `amount`: 100.50, 0.5, 2.5, Rs. 1,000.5 and INR 2,000.5 round up; -100.5 gives -101 (signed) and 101 (unsigned)                                                            |
| `cic/consumer/rules/NB12345671-03122026-101800.txt`  | `e66e870315f3c0345f150d93891555afa3ccd051c995094733caa2f28a70ea2f` | `d85568cb7d3f0cc6a70d3347e3f0a2010657f61c2aa1a192d703f698cb44ae15` | RL0040: written-off amount ₹1,000.50 gives 1001 (was 1000) |
| `cic/consumer/rules/result.json`                      | `7bbfc0663f8c883c4d9e3eb1d96de13cf62e14fda9c847850cc004535480b9c9` | `e345c9f1eadfc6e1bc70c259f1ae397ea2317b61bc81578686f4985c741678a8` | The same record and its corrections log |
| `cic/consumer/rules-check/unchecked.txt`              | `d46ec593822769989b69770ae5b5e0b33b232541f25b60dc7f09e72c70d3a96a` | `077e9794c60146d77ded431562530b611c163ece52905aec05f31ae30b363eb6` | RL0040, as in the rules file |
| `cic/oracle.json`                                     | `6570831013bbf2df2788331714708c3a40c033b985ca25e6577a3381d24f8b69` | `d5ca9a25696eb684e3e51e3214284ae5b91e9add2a4e82a0e9634d667bbd09c2` | The rounding mode and the copy's `cic_tools.py` hash                                                                                                                       |

Half up rounds a half away from zero (as Python's `ROUND_HALF_UP` and decimal.js's `ROUND_HALF_UP`
do). The copy converts a float through its shortest decimal form (`str`), so an amount given as a
decimal string rounds as written. Not changed: `cic_tools`'s interest rate (`'%.2f'`), which is not
an amount; 15.125 and 17.375 keep the oracle's binary rounding (15.12 and 17.38).

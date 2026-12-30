# Golden fixtures of the returns desk (`src/desk`)

What the owner's own Returns Desk tool gives, run unedited, once, outside CI. **Every company, borrower and figure is invented.**
The files are those of ComplyCl (`test/fixtures/returns-desk/`, made by its scripts in `tools/returns-desk/`), byte for byte, so that
both products and this package compare with one set (PR-OH-53 with LDC-64). They are never edited by hand: each one matches
`SHA256SUMS`, and `src/fixtures.test.ts` fails if one is changed, added or removed. To change one, run the tool again there.

The tool itself is not in this public repository.

| File | Made by | Holds |
| ---- | ------- | ----- |
| `statuses.json` | `tracker_status.py` | the status of every line of four worked-example trackers, as filed and with other profiles and other days: 15,319 in all |
| `events.json` | the four worked-example workbooks | the due date and status that Excel holds for 22 events |
| `late.json` | `client_trackers.py late` | the rows of the late report on three days |
| `cic-commercial.json` | `cic_commercial.py` (`fanout`, `incremental`) | three filled segment workbooks and the files made of them |
| `cic-import.json` | `raw_to_segments.py`, `cic_commercial.py`, `cic_balances_sheet.py` | a filed file, three raw files read against it, the mapping reports and the files made; the empty balances sheet |
| `dnbs02.json` | `DNBS-02 Working MASTER.xlsx`, recalculated by LibreOffice | three filled copies: one that agrees, one with faults, one empty |
| `dnbs13.json` | `dnbs13_nil_rollforward.py` | three NIL returns and the files made of them |
| `consumer-precheck.json` | `consumer_precheck.py` | four submission forms and the report on each |
| `mappings.json` | the tool's three mappings | the layouts the import tests use; only their descriptions are written anew, without the names of the files they came from |

## Where the kernel differs from the tool, on purpose

- The import's report has no column for the value: a finding names the row, the account and the field. So the words of a finding
  leave out the class "(NPA)", and those of the pre-check the PAN, the telephone number, the PIN code and the status they quote.
- Amounts are `Decimal`; the mapping's rounding `round` is half up. The golden mappings all say `truncate`.
- What the tool reads as "no" or as nothing is refused: an unknown layer, category or rule, an entry on no line of DNBS-02, a mapping
  without a column that every loan needs.

- **The import tells more.** Its written file equals the tool's, byte for byte, and its report has every line of the tool's. The golden
  tests list by name the lines that only the kernel has: an asset class or status it does not know, a class that differs from the one kept,
  a blank balance, a row with a figure and no name, an overdue amount without days or days without one, an overdue amount of the last file
  that stays, a bucket that no longer fits, a remark it cannot read, a balance on a closed loan, a day of closing that cannot be right, a
  ledger of another name, a value copied from the other loans.
- **An answer cannot contradict the raw file.** Days with no overdue amount, a standard loan with one, a closing with a balance and two values
  for one field are refused.
- **The import matches less.** An account number at the end of a ledger's name must stand as a word of its own (1303 is not 303). A record
  with two facilities is refused. What belongs to one borrower (telephone, e-mail address, registration numbers) is never copied.
- **DNBS-02:** a split to no line or by a name that two ledgers have, and a text that looks like a number ("9,300"), are refused. With a
  limit and an owned fund of nought or less the result is "NO OWNED FUND", not "Within the limit". The ratio is compared as it is, not
  rounded: 7.004 is above 7, though it shows as 7.
- **Events and statuses:** a rejection is no approval of a planned act, nor is one that came after it. An outcome, a decision or a filed day that fits no line is refused.
- **Pre-check:** the main borrower's rows are counted without those of a guarantor.

There is **no golden file for the NIL DNBS-08 and DNBS-09**: the tool that makes them could not be read from here. Their tests use
invented files built from the elements that RBI's taxonomy names. A field that no head of a return is known to have is refused, by name.

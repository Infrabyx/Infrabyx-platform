# Labour rules and payroll: a plan, nothing built

Owner order of 29 December 2026, group D. **No code until a second product needs it.** The plan is for **one table of rules**, not for a payroll. A payroll moves money and holds the most private facts of employees, so it stays in the product that runs it.

## What it would do

One signed set of rules that every product reads, as §12.3 of the Ecosystem Specification describes it: the definition of wages, minimum wages, provident fund, state insurance, overtime, leave, gratuity, bonus, professional tax and the labour welfare fund, for the Union and for each State.

It would be a rule pack like the others: `rules` and `regcalc` exist, and so do the review of single rows (guide §7oz) and values from a day on.

## What stays fixed

1. **Each row has its source, its first day and its State.** A change of the law is a new row; no old row is edited, because an old month is calculated with the old rule.
2. **A row nobody has read is not used.** The answer is then "not known", never a guess and never zero.
3. **One pure function for each rule:** wages and days in, an amount in paise out, with the row that it used. Rounding is part of the row, because each law rounds in its own way.
4. **No name, no PAN, no account in it.** The product gives figures and gets figures.
5. **It pays nobody and files nothing.** Payouts wait for their own plan (`docs/connections/bank-payouts-plan.md`).
6. An agent may point to a row that looks old. Only people change one.

## Steps

| Step | What                                                                                             | Needs                                            |
| ---- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1    | The list of rules, with the text of the law beside each: the Union and the States with employees | **Somebody who reads the law.** Most of the work |
| 2    | The table and its functions, empty of figures, with invented figures in the tests                | A second product that asks                       |
| 3    | The reviewed rows, State by State                                                                | Step 1                                           |
| 4    | The product with the payroll compares three past months: old figures against new                 | Step 3; no change of its payroll before          |

Size: step 2 is one pull request, step 3 one for each group of States.

## What the owner decides, when it is time

- Who reads the law, and which two people release a row.
- Which States come first.
- A new text for §12.3, which puts the table into `infrabyx-contracts`; it would live here beside the other rule packs.
- The key that signs the set (§12.3 asks for one of its own). It is a choice about cryptography. Recommended: the way the other rule packs are signed.
- `[OWNER-DECIDED 30 Dec 2026, on research]` §12.3 says that the four labour codes are in force since 21 November 2025 and that most State rules are still missing. On the day of step 1 each State's rules are read in its gazette; where none is found, the row is "not known".

# Bank payouts: the plan

Owner order of 29 December 2026, group C, step 3: payouts move money, so this is a plan only. **The owner said yes to steps 1 to 4 on 30 December 2026** (#402, R1-D-781): off, against stand-ins, Cashfree first. No ceilings, account, contract or cost yet. Step 5 and the first live payout each need a separate yes. The port `PAYOUTS` with its stand-in and tests has existed since R1-D-52. **Step 1 is built for Cashfree** (R1-D-782; [bank-payouts.md](bank-payouts.md)); RazorpayX waits for its published pages. **Step 2 is built** (R1-D-783); the ceilings are zero. **Step 3 is built** (R1-D-784). **Step 4 is built** (R1-D-785).

## What it would do

Pay money out of a lender's or a company's own account to a person or a supplier: a loan that is paid out, a refund outside the checkout, a bill. Two vendors from the start: **Cashfree Payouts** and **RazorpayX**. Both publish their interface. The rail through a lender's own bank (`DISBURSEMENT_RAIL`) stays separate and waits for a lender that names its bank (#100).

## What stays fixed in code

1. **Whose money.** The account belongs to the lender or the company. Money for a loan goes from the lender's account to the borrower's account, never through an account of Infrabyx. An account that is not the lender's is refused.
2. **Two people for each payout or for each list of payouts.** The approval names the receiver, the amount and the purpose; a changed payout needs a new one. An agent never starts one.
3. **Only a checked receiver.** The account's name was checked before, and a changed account is a new receiver with a new approval. A waiting time after a change, 24 hours by default.
4. **Limits** for one payout, for a day and for a receiver, each with a hard ceiling that no setting passes. All start at zero.
5. **Once.** The same payout sent twice pays once. After a timeout the software asks what happened; it never sends again by itself, and it never moves to the other vendor by itself.
6. **Not paid until the bank says so.** Only a state with the bank's reference counts as paid. A return reopens the case and tells a person.
7. **A stop button** that one person can press, and two people release.
8. **Off** (`int.payouts.<vendor>.enabled`), and never on in production without a further yes for that product.

## Steps, each a pull request of its own

| Step | What                                                                                 | Moves money                         |
| ---- | ------------------------------------------------------------------------------------ | ----------------------------------- |
| 1    | The two adapters against stand-ins, off; the contract cases; the swap                | No                                  |
| 2    | Limits, waiting time, stop button, the check of the receiver                         | No                                  |
| 3    | The daily comparison with the account's statement; every difference goes to a person | No                                  |
| 4    | A screen for the list, the approval and the state                                    | No                                  |
| 5    | The vendors' test systems, when the accounts exist                                   | Test money only                     |
| 6    | The first live payout of one product, with a small ceiling                           | **Yes: its own yes from the owner** |

## What the owner decides

- (a) Whether steps 1 to 4 may be built now, off and against stand-ins.
- (b) Which vendor comes first. Recommended: Cashfree, because its published software already gives the exact fields.
- (c) The hard ceilings, before step 5.
- (d) Accounts and contracts with the vendors, which cost money: not needed for steps 1 to 4.

Money goes straight between the lender's and the borrower's accounts, as the rules on digital lending ask, and the lender as payer carries the tax duty on payments to suppliers, until an official text says otherwise `[OWNER-DECIDED 30 Dec 2026, on research]`.

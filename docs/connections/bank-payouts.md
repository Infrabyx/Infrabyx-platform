# Bank payouts: Cashfree first, and what to ask it

Step 1 of [bank-payouts-plan.md](bank-payouts-plan.md) (owner's yes of 30 December 2026, #402; R1-D-782). `CashfreePayouts` of `@infrabyx/connectors/payouts` is written from the pages that Cashfree publishes for version 2 of Payouts, as read on 30 December 2026. It is **off**, has never called Cashfree, and moves no money. RazorpayX, the reference of IPB-01, comes second: its pages are on a site that this session could not reach.

## What it does

| Call                                    | What happens                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register a receiver                     | One account is one receiver. The name at the bank is compared first. A changed account is a new receiver and waits a day. Only one that Cashfree has verified is given back |
| Check the account and the holder's name | Asked at the product's own KYC adapter (`bankAccountVerify`). Cashfree's check is another service with another contract                                                     |
| Pay                                     | Two people have approved exactly this payout: account, receiver, amount, way, purpose and number. Written down, then asked for, then sent once                              |
| Ask how it stands                       | Always at Cashfree, also after a stop                                                                                                                                       |
| A notice of Cashfree                    | Its signature is checked, then the state is asked for. The notice itself decides nothing                                                                                    |
| Balance                                 | **Not there.** The published pages do not show how the answer names its token                                                                                               |

**Limits, waiting time and the stop** (step 2, R1-D-783) are the same for every vendor: one payout, one day, one receiver. The ceilings are in the code and are zero until the owner names them. One person stops an account's payouts, two release them.

**The daily comparison** (step 3, R1-D-784) puts the payouts beside the bank's own statement, which the product brings. Every debit without a payout, a second debit, another amount, a missing line or a payment that is open for too long goes to a person.

A payout is paid only when Cashfree says `COMPLETED` and gives the bank's reference. "Sent to the receiver" is not paid. A paid one can still come back (`reversed`). A payout has failed only when Cashfree lists the answer as a failure. An unclear answer, or one that says "seen before", is open: a person looks.

## What to ask Cashfree

1. **For how long does Cashfree know a `transfer_id`?** A second request with the same number is refused as `DUPLICATE_TRANSFER`, which the pages explain as "already present or processed". Is that so for ever? And how soon after a request can the number be asked for? We ask first and send once. If the answer is lost, we ask again, and for 15 minutes "not known" is not believed. After that only a new request of the product sends the same number once more. Once Cashfree has shown that it knows the number, it is never sent again.
2. **Whose account pays?** For a loan it must be the lender's own bank account, not an account of Cashfree or of a platform `[OWNER-DECIDED 30 Dec 2026, on research]`. Which kinds of `fundsource_id` are that?
3. How is the balance asked for in version 2, or which field of the older login answer is the token?
4. Does every completed transfer have a bank reference, also one within the same bank or by UPI? Without one it stays "on its way" here.
5. Can the answer name the way that the money took (`IMPS`, `NEFT`, …)? Every example says `BANK`.
6. Which day counts as the bank's value date?
7. How long after a success can a transfer be reversed, and how long can it be asked for?
8. What does `VERIFIED` prove about a receiver: that the account exists, or also the name?
9. Which secret signs the notices while two are active? The pages say the oldest active one.
10. Which of our addresses must be on its list?
11. `DUPLICATE_FAILED` means that the bank takes a payment for a repeated one. Is it certain that nothing was paid? Until then it is open for us, not failed.
12. What does Cashfree keep of a receiver, and for how long? There is a call that removes one; it is not built, because a removal is a deletion.
13. A name in Devanagari is refused by its rule of letters. How is such a receiver registered?
14. How is the name behind a UPI address checked? Without a check it is not paid here.
15. Which text does the statement of the paying account show for a transfer: the bank's reference (`transfer_utr`), our `transfer_remarks`, or both? And how does a return look there? The daily comparison finds a payment by one of the two.

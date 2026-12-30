# Account aggregators: Setu and Cashfree, and what to ask them

The lender is the financial information user. A service provider connects it to the account aggregators. `SetuAccountAggregator` is the first in the owner's order (#97). `CashfreeAccountAggregator` is the second, written from the four pages that Cashfree publishes, as read on 30 December 2026 (R1-D-777). Both are off and have never been tried.

## What each can do

|                               | Setu (to be confirmed with its test system)   | Cashfree                                                                                                                                |
| ----------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Kinds of data                 | Everything the port has                       | Deposit accounts only                                                                                                                   |
| More than one fetch over time | Yes                                           | No: one fetch for each consent                                                                                                          |
| The customer is named by      | The handle, with its account aggregator       | The mobile number. A handle that does not begin with one is refused. Which aggregator the customer takes is chosen on Cashfree's page   |
| The purpose of the consent    | Sent with each request                        | **No field for it.** The product lists the purposes that Cashfree has set for the account; every other request is refused               |
| The id of the lender as user  | Reported, and compared where the product asks | Not reported. A request that asks for the comparison is refused                                                                         |
| Ending a consent              | At the aggregator                             | **No call for it.** Nothing more is fetched here, and the answer says that the customer must end it at the aggregator (`stillOpenAtAa`) |
| Notices                       | Relayed by the platform, then read back       | The same; Cashfree's own form is not published                                                                                          |
| Form of the data              | ReBIT's                                       | Cashfree's own. `schemaVersion` says `cashfree-2023-12-18`                                                                              |

## What to ask Cashfree

1. How can the lender end a consent? If there is no call, this is a reason to keep Setu first: a borrower may end a consent at any time, and the lender should be able to pass that on.
2. Which purpose code stands in the consent that the customer sees, and who sets it? It must be the one of the loan.
3. Which id of the lender does the aggregator see, and does an answer name it?
4. Are other kinds of data (term deposits, funds, shares, GST) and a repeated fetch possible?
5. Is `consent_type` written `TRANSACTION` or `TRANSACTIONS`? The list and the example differ. We send what the list says.
6. Which hosts can the consent page have? The product must list them.
7. Does Cashfree call us when a consent or the data is ready, and how is that call signed?
8. Can the data come in ReBIT's form, with its version and the signature of the bank?
9. What does Cashfree keep of the data, and for how long?
10. Which of our addresses must be on its list?
11. What does SUCCESS say when an account is still READY or has no data? Can the same request be read again after DELIVERED, and for how long?
12. Is `fetch_type` a field of the request? It stands in the example and not in the list of fields.

## Others

Digio has an account aggregator service too, but publishes no addresses of its calls. Setu's pages do not answer an automatic reader, so `setu-aa` stays as it is until its test system exists.

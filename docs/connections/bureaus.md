# Credit bureaus: what to ask Experian, Equifax and CRIF High Mark for

The platform has everything around the call: the consent and the purpose, the enquiry that is never repeated by itself, the report scanned and kept in the lender's own storage, the summary, waiting for a report that comes later, and the switch. What is missing is how each bureau is called. The bureaus publish no document for that; they give it to a member. Nothing about it is guessed in the code: without it every call is refused with `not_configured`.

**Who asks: the lender.** The lender is the member of the bureau and signs in with its own credentials. The platform is its technology supplier and never a member.

**Where the answer goes.** Into one file in the lender product's own **private** repository, written against `BureauDialect` of `@infrabyx/connectors/bureau`. This repository is public: neither the document nor anything copied from it may come here.

## The same list for each bureau

1. The document of the interface for consumer reports, with its version, and the rules on whether a technology supplier may read it.
2. The address of the test system and of the live system, and whether both are in India.
3. How a call signs in: the names of the headers, how long a token lives, whether a client certificate or a fixed list of our addresses is needed.
4. The request: its format, the fields that must be there, how the purpose of the loan is named, and which fields carry the name, the PAN and the date of birth.
5. How a soft enquiry (it leaves no mark) differs from a hard one, and which purposes allow each.
6. Whether the member may send a reference of its own, and whether the same reference twice gives the same report or a second enquiry.
7. The answer: its format, the code for "nobody found", the code for "comes later", and how a report is read back.
8. The score: its name, its version and its range.
9. The loans: the codes for the kind of loan, the kind of lender, the ownership and the state, and how the days past due of each month are written.
10. The enquiries of others: which field holds the day.
11. Whether the bureau calls us when a late report is ready, from which address, and how it signs that call. Without a signature the call is only a hint, and the report is read back.
12. A call that asks for nobody and leaves no enquiry, for the test button.
13. Test persons, with a report, without one, and with a late one.
14. How many calls a minute are allowed, and how long a report may take.
15. How long a report may be kept, and what must be shown to the customer with it.

## For CIBIL as well

The CIBIL adapter was written from what is public. Points 2 to 9 confirm it before its first call.

## After the document is there

One developer needs the file described in `BureauDialect`, and the contract cases of `@infrabyx/testing` (`creditBureauContractCases`) against the bureau's test system. When these are green the adapter is marked `proven`, its switch may be turned on, and it can be chosen in `int.connections.credit_bureau`.

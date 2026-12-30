# The frame of a phone app: a plan, nothing built

Owner order of 29 December 2026, group D. **No code until a second product needs it.** Two products have an app today, built apart. This plan is for the moment when one of them changes its frame, or a third app starts.

## What it would do

**Part 1, the safe part** (no pictures, no colours):

| Piece             | What it settles once                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Session           | Kept in the phone's own key store; short access, renewal, sign-out everywhere (the customer sign-in of today)      |
| Lock              | Fingerprint, face or the phone's code after some minutes; a hidden screen in the list of open apps                 |
| Sound device      | The port DEVICE_ATTESTATION, which exists on the server; only the phone's side is missing                          |
| Certificate pins  | Exists already (guide §7pn)                                                                                        |
| Too old           | The server says which version is the lowest; the app explains it and leads to the store                            |
| Links and notices | Links that open the app, checked against the product's own addresses; push through the PUSH port, no content in it |
| Without network   | A list of requests that wait, each sent once                                                                       |

**Part 2, the look:** the colours, letters and distances of `brand` for a phone, and about ten parts: button, field, list, sheet, message, step bar, empty state, amount, date, help text. Accessible from the start: sizes, contrast, the phone's reader.

## What stays fixed

1. **No secret in the app.** Whatever ships in it can be read by anybody.
2. **A jailbroken or rooted phone is a sign, not a verdict.** The server decides what such a phone may still do.
3. **An update over the air never changes a right, a pin or the lock.** Those need the store.
4. No full account number, PAN or Aadhaar in a notice or in the list of open apps.
5. Permissions only at the moment of use. For lending, no access to contacts, call list, files or media `[OWNER-DECIDED 30 Dec 2026, on research]`.

## Steps

| Step | What                                                                            | Needs                                            |
| ---- | ------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1    | The Standard names Expo SDK 57; both apps are on 58. A new sentence, and an ADR | The owner: a text for IPB-01                     |
| 2    | A new package, `mobile-core`: part 1                                            | The owner: a new package                         |
| 3    | A second new package, `mobile-ui`: part 2                                       | Step 2 used by one product                       |
| 4    | Tests on real phones, Android and iOS                                           | The owner: a service or phones, which cost money |

Size: one pull request for each of steps 2 and 3. A product takes it after its first go-live, piece by piece.

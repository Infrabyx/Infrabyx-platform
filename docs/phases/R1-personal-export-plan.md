# Plan: an export for one person, sealed with a passphrase (PR-UDF-134)

**Status: plan only.** The owner asked for a comparison and a recommendation (23 Dec 2026, 14:45 IST). Nothing is built until the
owner says yes to a format: a new use of cryptography is on the locked list (CLAUDE.md).

## 1. What is asked

Udofin's "Download my data" (its phase 11b plan, §4) gives one borrower a package of their own data. `@infrabyx/export` exports a
tenant or some of its datasets, never one person, and its only sealing uses a key from the KMS (restricted folders, R1-D-441), which a
borrower could not use. Two things are missing:

1. the scope `SUBJECT`: the rows of one person;
2. a seal opened with a passphrase that the product never stores, in a format an ordinary phone and computer open without special
   software.

## 2. The formats compared

| Format                                                     | Strength                                                                                                                      | Opens on a phone or computer as bought                                                                                                                                                       | Verdict                                                                 |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **PDF with a password** (PDF 2.0, ISO 32000-2, revision 6) | AES-256. The passphrase is hashed quickly, so its own strength decides. No proof against tampering; the signed manifest helps | PDFium, the engine of Chrome and Edge, has the code for it. Apple's viewer: to be tested. People in India know it from bank statements and e-Aadhaar. Attached files open on a computer only | **Recommended**                                                         |
| ZIP with AES-256 (WinZip AE-2)                             | AES-256, 1,000 rounds of PBKDF2 with SHA-1 (weak today). File names are visible                                               | Windows File Explorer: no, Microsoft's page says it does not support encrypted archives. Apple's Files app: reported not to; to be tested                                                    | Needs an extra app on most devices                                      |
| ZIP with the old password scheme (ZipCrypto)               | Broken: known text in one file opens the rest                                                                                 | Widely                                                                                                                                                                                       | Refused: it only looks sealed                                           |
| Encrypted Excel or Word (ECMA-376 agile)                   | AES-256, 100,000 rounds of SHA-512                                                                                            | Only with Office or a like app; one file, not a package                                                                                                                                      | Not for a package                                                       |
| 7z with AES-256                                            | Strong                                                                                                                        | Nowhere without an app                                                                                                                                                                       | No                                                                      |
| OpenPGP, `age`, CMS                                        | Strong, and tampering is noticed                                                                                              | Nowhere without an app                                                                                                                                                                       | Right for companies, wrong for a borrower                               |
| A web page that opens itself (HTML with a script)          | As good as we write it: not an established format                                                                             | Computers mostly; a phone's file viewer often runs no scripts                                                                                                                                | No: our own invention, and it teaches people to type secrets into files |

Sources: Microsoft, [Zip and unzip files](https://support.microsoft.com/en-us/help/14200); PDFium,
[`cpdf_security_handler.cpp`](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/core/fpdfapi/parser/cpdf_security_handler.cpp).
The rounds of the ZIP and Office schemes, and all that is said of Apple's viewers, come from general knowledge and are [VERIFY].

## 3. Recommendation

**One PDF with a password (revision 6), which shows the data itself.**

- **On a phone** the borrower types the passphrase and reads everything: the README, then each dataset as a table, in their language.
  This is what the right to a summary needs, and it does not depend on opening a CSV on a phone.
- **On a computer** the same file also holds, as attachments, the CSV and XLSX files, `manifest.json` with its signature and the lenders'
  documents byte for byte. The attachments are encrypted with the rest.
- **The lenders' documents** stay available one by one in the app, so a phone loses nothing.
- **Size:** if the documents would make the file larger than 50 MB, they are left out and listed, and the borrower downloads them in the app.

Weak points, and what covers them:

- **A guessed password.** The format hashes quickly, so the password itself must be strong. A common reader refuses more than 32
  characters (owner, 25 Dec 2026, #344). The product therefore offers **five short words, each followed by a digit**, such as
  `acorn7basil3crisp9donor2eager4`. The words are the 1,100 of three to five letters in the public BIP39 English list of 2,048; the
  digits are 2 to 9, because 0 and 1 are taken for letters. Strength: 5 × log2(1,100) + 5 × log2(8) = 50.5 + 15 = **65.5 bits**, all
  from the random choice, so it holds when the attacker knows the list and the rule. Length: 20 to 30
  characters. A password of the borrower's own has 14 to 32 characters and is not on the common list. Udofin shows it once;
  if it is lost, the borrower asks for a new package.
- **A changed file.** PDF encryption does not prove that nothing changed. The signed manifest inside does, for a person who checks it.
- **The two passwords of a PDF.** The owner password is random and thrown away, so nobody holds a second key.

**Before any build,** a sample file must open with its passphrase in the viewers that come with an iPhone, an Android phone, Windows
and a Mac. Chrome can be tested here. The other three need a person with the devices: half an hour. If the iPhone fails, this plan
comes back to the owner.

## 4. What would be built, after the yes

| Part                  | Content                                                                                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@infrabyx/crypto`    | The standard security handler, revision 6, to write only, tested against the values of the standard and by opening the file in PDFium                                                                                              |
| `@infrabyx/export`    | Scope `SUBJECT`: each entity of the map names its person column; one without it is left out and listed in `withheld[]`, never exported whole. A hook for the README. The profile's own file names                                  |
| `@infrabyx/export`    | The passphrase comes with the job's own call and is held in memory for that run only. It is never in the queue, the job row, the ledger or a log. So the package is made while the person waits, or they type the passphrase again |
| `@infrabyx/contracts` | Types only, optional                                                                                                                                                                                                               |
| Migration             | The scope type `SUBJECT`; the person's id is kept on the job, as ledger entries keep it                                                                                                                                            |

Who may ask: the person themself, after a step-up, for their own id only, which comes from the session and not from the request. Staff
cannot ask for one through this route. Opt-in: a product whose map names no person column has no such scope.

Tests: another person's rows never appear (two people in one tenant, and one person in two tenants); an entity without a person column
is withheld; the passphrase is in no table and no log line; a wrong one does not open the file; PDFium shows the text with the right one.

Size: M to L, one minor of `crypto`, `export` and `contracts`. The purge of the package after 7 days is Udofin's (its #417).

## 5. For the owner

1. The format: a PDF with a password, revision 6 (recommended)?
2. The password rule: five short words and digits, or the borrower's own of 14 to 32 characters (settled by #344)?
3. Who can try the sample on an iPhone, an Android phone, Windows and a Mac?

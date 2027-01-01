# The application named in a status

**Date:** 1 January 2027. **State:** text request PR-133 (question #433), approved by the owner on 1 January 2027 (R1-D-836). Version 1.9 of the Specification (#970) holds the words.

## The point

A service provider sends an application with its own reference. The lender answers with a receipt and no content, and gives the application its own number. The lender's first message then carries that number alone, so the provider cannot tell which of its applications it is about. Udofin found this while connecting with Finbyx, and sends no application until it is solved (PR-UDF-183).

**Recommended answer: yes.** The field is optional, so every message of today stays valid.

## Old and new words of section 6.2, row `ApplicationStatusChanged`

| Old words                                                            | New words                                                                                                                                                                   |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "from, to, reason_code; optional: the lender's status text _(v1.6)_" | "from, to, reason_code; optional: the lender's status text _(v1.6)_, **lsp_application_ref, as `ApplicationSubmitted` gave it, always in the first one of an application**" |

Key, signature and owner of the message do not change.

## Who needs it

| Product    | What it does                                                              |
| ---------- | ------------------------------------------------------------------------- |
| Finbyx     | Sends the field, at least in the first status of an application           |
| Udofin     | Finds its application by the field, and keeps the lender's number with it |
| The others | Nothing                                                                   |

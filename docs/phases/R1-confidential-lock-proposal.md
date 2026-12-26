# Proposal for the Standard: no fixed lock on CONFIDENTIAL (PR-085)

**Status: for the owner to file. Nothing in the code changes before that.** Owner's answer (b) to OWNER-QUESTIONS #372, 26 December 2026.

## The text

In IPB-01 §01.4.7, replace the paragraph that begins with "Rules:" by:

> Rules: STORAGE adapters normalise all of the above to `putWithRetention` and `assertImmutable`. A bucket class is `AUDIT`, `REGULATED`,
> `CONFIDENTIAL`, `GENERAL`, `PUBLIC_ASSETS`. `AUDIT` and `REGULATED` always run with a lock; `CONFIDENTIAL`, `GENERAL` and `PUBLIC_ASSETS` run
> without one. Retention defaults: `AUDIT` 8 years; `REGULATED` per product retention rule (minimum 8 years for FBX/UDF loan records **[VERIFY:
> product-specific statutory retention]**).
>
> A file that a law or a regulator requires to be kept is written to `REGULATED`, whatever its data class, and the product names the duty and its
> period in its retention rule. Every other customer file goes to `CONFIDENTIAL`. It is kept for as long as its purpose lasts, and is then removed
> by the lifecycle of the tenant's policy or by an approved erasure (IPB-02-24, IPB-02-80).
>
> A `CONFIDENTIAL` bucket keeps versioning on. Removing a version is a right of the erasure role alone: no role of the application, and no person in
> daily work, holds it. The copy in the second region stays.

In IPB-01 §01.4.4.2, the port for hearing recordings, add after "Recordings move to STORAGE with retention lock": "in the class `REGULATED`".

## Why

A lock in compliance mode cannot be shortened by anybody. With one year on every confidential file, a person who asks for the deletion of a paper
waits up to a year, although its purpose is over (DPDP Act 2023 s.8(7), s.12).

## What is given up, and what stands in its place

Today nobody can delete a confidential file for a year: no thief with an administrator's password, and nobody by mistake. That protection goes.
Versioning, the separate right to remove a version, and the copy in the second region take its place. They are weaker, because an administrator
of the storage account can still change them.

## What changes in the code afterwards

- The three Terraform modules `object_storage` (AWS, Azure, Google) lock `AUDIT` and `REGULATED` only, and the policy tests with them.
- The product guide says how a product chooses between `CONFIDENTIAL` and `REGULATED`.
- **No production bucket exists yet,** as far as this repository knows. A file that is already locked stays locked until its date.
- Each product looks once through the kinds of files it writes to `CONFIDENTIAL` and moves those with a legal duty to `REGULATED`.

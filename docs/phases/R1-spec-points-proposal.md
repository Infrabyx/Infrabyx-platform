# Four points in the specifications: a proposal for the owner

31 December 2026. Text only. Nothing in `docs/ipb/` or `docs/ecosystem/` is changed. To merge points 1 to 3 needs the owner's yes; each can be answered alone. Point 4 has it.

| Point                       | Request | What is wrong                                                                                               | Proposal                                         |
| --------------------------- | ------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1. Expo 57 or 58            | PR-114  | The Standard names Expo SDK 57. SDK 58 has been out since 29 September 2026, and the two apps use it        | 58, with an ADR, because a major needs one       |
| 2. The storage lock         | PR-115  | Two sentences say that regulated data always lies under a lock. §01.4.7 says: only what has to be kept      | Make the two sentences say what §01.4.7 says     |
| 3. Ecosystem §6.29 and §4.5 | PR-116  | §4.5 lets LawDocs read the directory of professionals. §6.29 does not name it, and names readers §4.5 lacks | Name the same readers in both                    |
| 4. The name of the sample   | PR-117  | The lender in the examples gets an invented name                                                            | "Demo Finance Private Limited" (the owner's yes) |

## 1. Expo SDK (PR-114)

`expo` 58.1.5 is the current version on npm; its template takes React Native 0.88.2 and React 19.3.0 (read on 31 December 2026). The platform has no package that uses Expo, so nothing here changes in code.

| Place                                             | Old words                                  | New words                                  |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------------ |
| IPB-01-05                                         | "Expo SDK 57 (mobile products)"            | "Expo SDK 58 (mobile products; ADR-0026)"  |
| IPB-01, the tree of a repository                  | "Expo SDK 57 — only where the product has" | "Expo SDK 58 — only where the product has" |
| IPB-01 §01.4.12, row Mobile                       | "Expo SDK 57 (RN 0.86)"                    | "Expo SDK 58 (RN 0.88)"                    |
| IPB-01, the paragraph on Udofin                   | "Expo SDK 57 mobile is primary"            | "Expo SDK 58 mobile is primary"            |
| Ecosystem Spec, the table of runtimes, row Udofin | "(Expo SDK 57 mobile)"                     | "(Expo SDK 58 mobile)"                     |
| `CLAUDE.md`, "Locked stack"                       | "Expo SDK 57 where mobile is touched"      | "Expo SDK 58 where mobile is touched"      |

IPB-12 F6 stays: it tells how 57 became 58. With a yes, ADR-0026 is written in the same pull request.

## 2. The storage lock (PR-115)

§01.4.7 (version 1.1, PR-085) says: a file that a law or a regulator requires to be kept goes to `REGULATED`, whatever its data class, and every other customer file goes to `CONFIDENTIAL`, which has no lock. Two older sentences still say that all data of the class REGULATED lies under a lock. By them a file that nobody has to keep could not be erased when its person asks. What is built follows §01.4.7.

**IPB-01-28, first sentence**

- Old: "Buckets holding REGULATED or audit data run with Object Lock (or the equivalent in 01.4.7) in **compliance** mode with a retention period set from the retention policy, never governance mode."
- New: "The buckets of the classes `AUDIT` and `REGULATED` run with Object Lock (or the equivalent in 01.4.7) in **compliance** mode with a retention period set from the retention policy, never governance mode. What goes there is a file that has to be kept, whatever its data class (§01.4.7)."

**IPB-02 §02.4.3.1, row REGULATED**

- Old: "Object Lock buckets (one exception: IPB-01-28)"
- New: "a bucket with Object Lock for what a law or a regulator requires to be kept; otherwise a `CONFIDENTIAL` bucket without a lock, under the tenant's own key (§01.4.7; one more exception: IPB-01-28)"

This row belongs to a control of IPB-02. The new words are not stricter than the old ones, so the owner should read this point most carefully. Without a yes, the built way stays as §01.4.7 describes it.

## 3. The readers of the directory (PR-116)

| Place                                                                 | Old words                                                   | New words                                                                                                                                          |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| §6.29, `GET /v1/directory/professionals`                              | "FX (RS R11), Udolex, group legal tools and websites → OH9" | "FX (RS R11), Udolex, LD, group legal tools and websites → OH9"                                                                                    |
| §6.29, `GET /v1/directory/professionals/{id}`                         | "FX (RS R11), Udolex → OH9"                                 | "FX (RS R11), Udolex, LD → OH9"                                                                                                                    |
| §4.5, row `directory.professional:read`, `directory.allocation:write` | "Finbyx RS and Udolex (Part 6.29)"                          | "Finbyx RS and Udolex (Part 6.29); LawDocs, see below; the group's legal tools and websites: the search alone, with `directory.professional:read`" |

Nobody gets a right that neither part gives today. In code a right opens only with a link that two people of the Operations Hub made (R1-D-718), so nothing changes by itself.

## 4. The name of the sample (PR-117)

The owner's yes of 31 December 2026: the lender in the examples of IPB-07 and IPB-08 is called "Demo Finance Private Limited", an invented name. A pull request of its own brings it in.

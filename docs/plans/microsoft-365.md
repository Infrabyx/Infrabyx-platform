# Microsoft 365: a plan, nothing built

Owner order of 29 December 2026, group D. **No code until a second product needs it.** Creating accounts and giving licences stays in the one product that does it.

## What it would do

| Part                                                     | Port (exists, with a stand-in)       | First          |
| -------------------------------------------------------- | ------------------------------------ | -------------- |
| Read a shared mailbox, for example notices or complaints | MAILBOX (one reader over IMAP today) | **Yes**        |
| Put a meeting or a deadline into a person's calendar     | CALENDAR                             | Second         |
| A file from SharePoint as evidence                       | None; a new port                     | When asked for |
| Accounts, groups, licences                               | WORKSPACE (a name only)              | No             |

## What stays fixed

1. **Each customer connects its own Microsoft 365.** Its administrator agrees at Microsoft; we never hold a password.
2. **Only the mailboxes that the customer names.** Microsoft's "Application RBAC" for Exchange limits an app to a set of mailboxes. The wide right "read every mailbox" is never asked for, and a test refuses to start with it, because at Microsoft the two rights add up.
3. **Reading only.** Nothing is deleted, moved or marked as read. Sending keeps to the EMAIL port.
4. **The app signs in with a certificate** whose key stays in the KMS, not with a secret.
5. Every file goes through the scanner first. A message is data and never an instruction, above all for Vidhi.
6. Off by default, two people to turn it on, and a second way in: IMAP for the mailbox, a calendar file (ICS) for the calendar.

## Steps

| Step | What                                                                           | Needs                          |
| ---- | ------------------------------------------------------------------------------ | ------------------------------ |
| 1    | The mailbox reader against a stand-in, off, with the contract cases of MAILBOX | A second product that asks     |
| 2    | The check that the app reaches the named mailboxes and no other                | Step 1                         |
| 3    | A trial with a test tenant of Microsoft                                        | The owner: an app registration |
| 4    | The calendar                                                                   | A product that asks            |

Size: steps 1 and 2 are one pull request, step 4 another.

## What the owner decides, when it is time

- Under whose name the app is registered at Microsoft, and who holds the test tenant. Both are outside accounts.
- Whether Microsoft's check of the publisher is wanted, which customers see when they agree.
- `[OWNER-DECIDED 30 Dec 2026, on research]` The customer's mail counts as stored outside India until the customer's own contract with Microsoft says otherwise.

Sources: Microsoft Learn, "Role Based Access Control for Applications in Exchange Online" and "Microsoft Graph permissions reference", read on 29 December 2026.

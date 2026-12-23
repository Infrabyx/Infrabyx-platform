---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/notify": minor
"@infrabyx/config": minor
---

A customer can add a second login to the account and remove one again (PR-EQ-013): `startLoginLink`, `confirmLoginLink`, `startLoginUnlink`, `confirmLoginUnlink`, `secondLogin`; `CustomerOtpSender.notice` and `noticeClasses`. Off until `int.identity.customer.second_login.enabled`. Migration `connectors` 0019 must run before this version starts: every customer sign-in reads its table. R1-D-557; guide §7ko.

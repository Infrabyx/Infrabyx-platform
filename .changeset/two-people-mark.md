---
"@infrabyx/config": minor
---

A tenant marks a setting "needs two people": `org.settings.two_people.<key>`, set by one person and taken off by two (PR-LD-67, R1-D-741; guide §7oy). Migration `config/0018`; run `infrabyx-migrate --settings` after it. `approvalActions` may stand on any key that is not locked.

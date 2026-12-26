---
"@infrabyx/config": minor
---

`approvalActions` on a key under maker-checker: the settings guard accepts an approved request of these actions too, and `scheduleApproved` is open to such a key (PR-FBX-1011, R1-D-648). Migration `config/0015`; then run `infrabyx-migrate --settings`.

---
"@infrabyx/connectors": minor
---

Rules: the time limit bounds the engine's own work (PR-FBX-900; R1-D-412). `compiled()` takes a match result `{ rows, workMs }` and `{ reportsWork: true }`; the `zen` adapter reports ZEN's own evaluation time, so a wait for a pool thread or an event-loop stall no longer makes a valid decision `UNDETERMINED`. A real overrun, an error and a hung engine (past `waitCeilingMs`, ten budgets, at least 1 s) stay `UNDETERMINED`. `json-rules` and `memory` are timed as before.

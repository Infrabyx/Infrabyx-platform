---
"@infrabyx/config": minor
---

A database address names one server, and that is the one `pg` calls (PR-LD-55, security; R1-D-706). `databaseConnection` and the guard `db-tls` refuse `host`, `hostaddr`, `port`, `user`, `db`, `dbname`, `database`, `options`, `service`, `servicefile`, `passfile`, `target_session_attrs` and `load_balance_hosts` behind the "?", in any case of letters, and an address that names no server. New: `targetNamesIn` and `namesServer`.

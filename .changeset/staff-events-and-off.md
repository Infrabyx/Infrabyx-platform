---
"@infrabyx/config": minor
"@infrabyx/tenancy": minor
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
---

Security (owner answer #347). Guide §7lo; R1-D-594. Migrations `config` 0012 and `tenancy` 0048.

`SettingsService` and the database guard: for a key where only switching off needs a checker, `false` needs one whenever the setting is on at that moment, stored or by default. A version that is due and another role's value count as well, and `setInitial` refuses such a `false`.

`StaffKeys`: a passkey added to a staff account and removed again between two reads is announced too, from Keycloak's own events (`passkeyEventsOf`; `applyRealm` turns them on in a staff realm). New warning `key_events_off`.

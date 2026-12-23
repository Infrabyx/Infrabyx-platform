---
"@infrabyx/tenancy": minor
"@infrabyx/config": minor
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/notify": minor
"@infrabyx/hlp": minor
---

Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

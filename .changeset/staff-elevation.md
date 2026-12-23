---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
"@infrabyx/notify": minor
"@infrabyx/hlp": minor
---

Time-limited elevation for platform staff (PR-EQ-028): `StaffElevation` (request, approve, decline, end, open, list), `assertHardwarePasskey`, `KernelContext.elevationGrantId`, the kernel's check on every transaction with the options `requireStaffElevation` and `elevatedActions` (off by default), the event `StaffElevationGranted` and the mandatory notice class `staff.elevation` (migration 0043). R1-D-560; guide §7kr.

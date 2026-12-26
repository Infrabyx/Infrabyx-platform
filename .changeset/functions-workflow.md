---
"@infrabyx/workflow": minor
---

`RecordDuties`: the duties of one record, with a person as owner, a note or a file as proof, and lists only for those who may see the record. `holidayListCalendar` and `onHoliday`: due days that move off the holidays of a State. Migration `0014_record_duty.sql`. `nextDue` leaves out no turn of a daily, weekly or fortnightly rule with a long time to act, so `ObligationLibrary` raises more tasks for such rows. A calendar that lacks the next year no longer stops the completion of a task (PR-LD-54, R1-D-682).

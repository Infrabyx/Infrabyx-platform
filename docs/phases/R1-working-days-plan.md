# R1 plan: working days (C5)

Order of the owner, 29 Dec 2026, part C5. Decision R1-D-724; guide §7ok. A minor of `contracts`, `config` and `workflow`; nothing breaks.

## What is there

`regcalc` counts working days inside its share-loan part, `workflow` has one list for each State, `config` and `registers` take a calendar from the product, and nobody keeps one. Five products each wrote their own list, their own "add n working days" and, two of them, their own last day of a period.

## What is built

1. **`@infrabyx/contracts/calendar`**, plain functions on dates (`YYYY-MM-DD`), with no clock and no list of holidays:
   - `WorkingCalendarData`: the days off every week, the years the list is complete for, the holidays with their names, days worked in spite of the week, the source and its date, and whether counsel confirmed it;
   - `workingCalendar(...lists)`: a day works when every list says so; a day of a year that a list lacks is refused, never guessed;
   - `holidayCalendar(holidays)`: Monday to Friday, as today;
   - `addWorkingDays`, forwards and backwards; `moveToWorkingDay`; `countDays`, calendar or working days, and which ends count;
   - `lastDay(from, period, rule)`: whether the first day counts, and what happens when the last day is closed;
   - `monthDates`, which holds on to the day of the month (31 Jan, 28 Feb, 31 Mar), and `daysByMonth`;
   - `localDay(instant)`: the day in India.
2. **Two settings,** empty: `org.calendar.days.{calendar}` for each list, changed by two people, and `org.calendar.entity`, which lists count for a company and for which use. They bring the ledger, the history and "from a day on" with them. `calendarFor` in `config` reads both.
3. **`workflow`** takes such a calendar for duties and obligations: a missing year waits, as with its own list.
4. **`regcalc`** keeps `holidayCalendar` and its import. ADR-0015 allows it no `@infrabyx` package, so the rule moves to a file of its own there, and a test compares the two.

## What is not built

No list of holidays, no reading of a gazette, no date in Indian numbering, no change of a day that a product has stored.

## Tests

Months of 28, 29, 30 and 31 days; the first day in and out; a last day on a holiday, before and after; two lists together; a missing year; a day that does not exist; the settings refuse a wrong list; the value of a day in the past.

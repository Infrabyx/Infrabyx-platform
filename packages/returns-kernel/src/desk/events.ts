// The due date and the status of a return or an intimation that an event starts, as the owner's event log
// gives them (golden: test/desk-fixtures/events.json).
import { ReturnsKernelError } from "../errors.js";
import { calendarDate } from "../packs.js";
import { addDays, addMonths, daysBetween, workingDay } from "./dates.js";
import { bookOf, type ReturnKind, type ReturnRulesPack } from "./packs.js";
import { holidaySet, nextCreditDue, type ReturnLineStatus } from "./status.js";

export interface ReturnEvent {
  /** The day the event happened, or the day an act that needs approval is planned; its time as HH:MM. */
  readonly triggerOn: string | null;
  readonly triggerTime?: string | null;
  /** The day the regulator gave, where the rule is "as asked". */
  readonly givenOn?: string | null;
  readonly filedOn?: string | null;
  readonly filedTime?: string | null;
  /** One of the book's `outcomes`, and its day. */
  readonly outcome?: string | null;
  readonly outcomeOn?: string | null;
}

export interface ReturnEventState {
  /** A day, or a day and a time for a rule in hours ("2026-08-12T15:40"). */
  readonly due: string | null;
  readonly status: ReturnLineStatus | "Enter the dates";
  /** The planned day has passed and no approval is recorded. */
  readonly beforeApproval: boolean;
  readonly closed: boolean;
}

export interface ReturnEventInput {
  readonly pack: ReturnRulesPack;
  readonly kind: ReturnKind;
  /** The code of an event of the book. */
  readonly code: string;
  readonly event: ReturnEvent;
  readonly asOf: string;
  readonly holidays: readonly string[];
}

const day = (v: string | null | undefined, field: string): string | null =>
  v === null || v === undefined ? null : calendarDate(v, `event.${field}`);
function at(on: string, time: string | null | undefined, field: string): string {
  if (time !== null && time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new ReturnsKernelError("input_invalid", "must be a time as HH:MM", `event.${field}`);
  return `${on}T${time ?? "00:00"}`;
}

export function returnEventState(input: ReturnEventInput): ReturnEventState {
  const { pack, event: e } = input;
  const book = bookOf(pack, input.kind);
  const item = book.items.find((i) => i.code === input.code);
  if (!item || item.type !== "Event")
    throw new ReturnsKernelError("input_invalid", "is not an event of the book", "code");
  const asOf = calendarDate(input.asOf, "asOf");
  const holidays = holidaySet(input.holidays);
  const on = day(e.triggerOn, "triggerOn");
  const given = day(e.givenOn, "givenOn");
  const filedOn = day(e.filedOn, "filedOn");
  const outcomeOn = day(e.outcomeOn, "outcomeOn");

  const due = ((): string | null => {
    if (item.rule === "R") return given;
    if (on === null) return null;
    switch (item.rule) {
      case "C":
        return addDays(on, item.days);
      case "W":
        return workingDay(on, item.days, holidays);
      case "M":
        return addMonths(on, item.days);
      case "B":
        return addDays(on, -item.days);
      case "H": {
        const from = Date.parse(`${at(on, e.triggerTime, "triggerTime")}:00Z`);
        return new Date(from + item.days * 3_600_000).toISOString().slice(0, 16);
      }
      // rejected credit data goes back before the next submission is due
      case "X":
        return nextCreditDue(pack, on);
      // P: the approval is needed by the planned day; I: at once
      default:
        return on;
    }
  })();

  const outcome = e.outcome ?? null;
  if (outcome !== null && !book.outcomes.includes(outcome))
    throw new ReturnsKernelError("input_invalid", "is not an outcome of the book", "event.outcome");
  const closed = outcome !== null && book.closed.includes(outcome);
  // a rejection or a return closes the application, and approves nothing
  const approved = outcome !== null && book.approved.includes(outcome) && outcomeOn !== null;
  // done before the approval: it is still open, or it came later
  const beforeApproval =
    item.rule === "P" &&
    on !== null &&
    on < asOf &&
    (!approved || (outcomeOn !== null && outcomeOn > on));
  const timed = item.rule === "H";
  const status = ((): ReturnEventState["status"] => {
    if (filedOn !== null) {
      if (due === null) return "Filed";
      if (timed && !e.filedTime && filedOn === due.slice(0, 10))
        throw new ReturnsKernelError(
          "input_invalid",
          "is needed on the day a rule in hours ends",
          "event.filedTime",
        );
      const filed = timed ? at(filedOn, e.filedTime, "filedTime") : filedOn;
      return filed <= due ? "Filed on time" : "Filed late";
    }
    if (due === null) return "Enter the dates";
    if ((timed ? `${asOf}T00:00` : asOf) > due) return "OVERDUE";
    return daysBetween(asOf, due.slice(0, 10)) <= 7 ? "Due within 7 days" : "Due";
  })();
  return { due, status, beforeApproval, closed };
}

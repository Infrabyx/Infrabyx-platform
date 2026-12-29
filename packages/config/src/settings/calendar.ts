// The lists of holidays of a tenant and which of them count for a company (C5; R1-D-724):
// `org.calendar.days.{calendar}` and `org.calendar.entity`, both empty until somebody fills them.
import {
  CalendarError,
  EntityCalendars,
  WorkingCalendarData,
  workingCalendar,
  type WorkingCalendar,
} from "@infrabyx/contracts/calendar";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { ResolutionScope } from "./types.js";

const DAYS = "org.calendar.days." as const;

/** Why a value of one of the two keys is refused, or null. A key of another kind is not looked at. */
export function calendarSettingError(key: string, value: unknown): string | null {
  const shape = key.startsWith(DAYS)
    ? WorkingCalendarData
    : key === "org.calendar.entity"
      ? EntityCalendars
      : null;
  const issue = shape?.safeParse(value).error?.issues[0];
  return issue ? [issue.path.join("."), issue.message].filter(Boolean).join(": ") : null;
}

/** `SettingsService` by shape. */
export interface CalendarSettings {
  get(
    ctx: KernelContext,
    key: "org.calendar.entity" | `org.calendar.days.${string}`,
    scope?: ResolutionScope,
    opts?: { asOf?: Date | string },
  ): Promise<unknown>;
}

/**
 * The working days of a company for one use (`office`, `bank`): the lists that `org.calendar.entity`
 * names for it, taken together. Refused with `calendar_required` when no list is named or one is
 * missing, so that a day is never worked out without its holidays. With `asOf`, the lists as they
 * stood at that instant: a day worked out then can be worked out again.
 */
export async function calendarFor(
  settings: CalendarSettings,
  ctx: KernelContext,
  o: { entityId: string; use: string; asOf?: Date | string },
): Promise<WorkingCalendar> {
  const at = o.asOf === undefined ? {} : { asOf: o.asOf };
  const uses = EntityCalendars.safeParse(
    (await settings.get(ctx, "org.calendar.entity", { entityId: o.entityId }, at)) ?? {},
  );
  const codes = uses.success && Object.hasOwn(uses.data, o.use) ? uses.data[o.use] : undefined;
  if (!codes)
    throw new CalendarError("calendar_required", `no list of holidays is chosen for "${o.use}"`);
  const lists = await Promise.all(
    codes.map(async (code) => {
      const list = await settings.get(ctx, `${DAYS}${code}`, {}, at);
      if (list === null || list === undefined)
        throw new CalendarError("calendar_required", `the list of holidays "${code}" is empty`);
      return list as WorkingCalendarData;
    }),
  );
  return workingCalendar(...lists);
}

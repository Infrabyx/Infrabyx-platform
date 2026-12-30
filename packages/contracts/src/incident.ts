// The record of an incident of your own organisation (common part C4; docs/phases/R1-incident-record-plan.md;
// R1-D-729; IPB-02 §02.4.8): the clocks, who was told and when, and drafts of the notices. Data and plain
// functions. A clock is data with its source; none of this decides that a law applies, and nothing sends.
import { z } from "zod";
import { CalendarError, lastDay, localDay, type BusinessCalendar } from "./calendar.js";
import {
  CERT_IN_INCIDENT_CATEGORIES,
  SECURITY_INCIDENT_CLASSES,
  SECURITY_INCIDENT_STATUSES,
} from "./events/grc-events.js";
import { PROVIDER_INCIDENT_SEVERITIES } from "./events/spec-events.js";
import { idSchema } from "./ids.js";
import { words } from "./incident-text.js";

export { CERT_IN_INCIDENT_CATEGORIES };

const Day = z.iso.date();
const At = z.iso.datetime({ offset: true });
const Code = z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/, "a lower-case id");
const once = (v: readonly string[]) => new Set(v).size === v.length;

export const IncidentId = idSchema("inc");
export const IncidentEntryId = idSchema("ien");

// ---- the clocks ----------------------------------------------------------------------------------

export const IncidentClock = z.strictObject({
  id: Code,
  name: words(2, 200),
  /** Who is told, for a person to read: an office, never somebody's name. */
  to: words(2, 200),
  /** The law, rule or contract, and the day on which somebody last read it there. */
  source: z.strictObject({ text: z.string().min(3).max(500), readOn: Day }),
  /** Who confirmed it, by role, and when. Null: nobody in the product has taken it over yet. */
  confirmed: z.strictObject({ by: z.string().min(2).max(100), on: Day }).nullable(),
  /** `noticed`, the time at which you noticed the incident, or a fact that is recorded later. */
  countsFrom: Code.default("noticed"),
  /** Null: without delay. `days` and `working_days` end with the last day in India, the first not counted. */
  within: z
    .strictObject({
      count: z.number().int().min(1).max(3650),
      unit: z.enum(["minutes", "hours", "days", "working_days"]),
    })
    .nullable(),
  /** Only for these classes of incident. Left out: for every one. */
  classes: z.array(z.enum(SECURITY_INCIDENT_CLASSES)).min(1).refine(once).optional(),
  /** The duty begins with this day. The clock runs before it too, as good practice. */
  inForceFrom: Day.optional(),
});
export type IncidentClock = z.infer<typeof IncidentClock>;

/** The clocks of a product, each once. It throws on a wrong or doubled one. */
export function incidentClocks(list: readonly z.input<typeof IncidentClock>[]): IncidentClock[] {
  const out = list.map((c) => IncidentClock.parse(c));
  if (!once(out.map((c) => c.id))) throw new RangeError("a clock is named twice");
  return out;
}

const PERSONAL_DATA = [
  "DATA_BREACH",
  "UNAUTHORISED_ACCESS",
  "MALWARE",
  "PHISHING",
  "OTHER",
] as const;
const RULE_7 =
  "IPB-02-58, which names the Digital Personal Data Protection Act, 2023, s. 8(6), and Rules, 2025, rule 7 [OWNER-DECIDED 30 Dec 2026, on research]";
const readOn = "2026-12-29";

/**
 * To begin with: the clocks that the Standard names (IPB-02-57 to -61). Take those that are yours, add
 * your own, such as a contract's, and write who took each over.
 */
export const INCIDENT_CLOCKS = Object.freeze({
  /** CERT-In: six hours from noticing it. */
  certIn: IncidentClock.parse({
    id: "cert_in",
    name: "Report to CERT-In",
    to: "CERT-In",
    source: {
      text: "IPB-02-57, which names the CERT-In Directions of 28 April 2022, para (ii) [OWNER-DECIDED 30 Dec 2026, on research]",
      readOn,
    },
    confirmed: null,
    within: { count: 6, unit: "hours" },
  }),
  /** The Data Protection Board, the first word. */
  board: IncidentClock.parse({
    id: "dp_board",
    name: "First notice to the Data Protection Board",
    to: "Data Protection Board of India",
    source: { text: RULE_7, readOn },
    confirmed: null,
    within: null,
    classes: [...PERSONAL_DATA],
    inForceFrom: "2027-05-13",
  }),
  /** The Data Protection Board, the detailed report. */
  boardReport: IncidentClock.parse({
    id: "dp_board_report",
    name: "Detailed report to the Data Protection Board",
    to: "Data Protection Board of India",
    source: { text: RULE_7, readOn },
    confirmed: null,
    within: { count: 72, unit: "hours" },
    classes: [...PERSONAL_DATA],
    inForceFrom: "2027-05-13",
  }),
  /** Each person whose data it is. */
  people: IncidentClock.parse({
    id: "people",
    name: "Notice to each person whose data is affected",
    to: "The people whose data is affected",
    source: { text: RULE_7, readOn },
    confirmed: null,
    within: null,
    classes: [...PERSONAL_DATA],
    inForceFrom: "2027-05-13",
  }),
  /** The review afterwards, from the time at which it was over (the fact `resolved`). */
  review: IncidentClock.parse({
    id: "review",
    name: "Review of the incident",
    to: "Your own people",
    source: { text: "IPB-02-61", readOn },
    confirmed: null,
    countsFrom: "resolved",
    within: { count: 5, unit: "working_days" },
  }),
});

// ---- what people write -----------------------------------------------------------------------------

const DataCodes = z
  .array(z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/))
  .max(32)
  .refine(once, "a category is named once");

const State = {
  /** `SEV1` (most severe) to `SEV4`. */
  severity: z.enum(PROVIDER_INCIDENT_SEVERITIES),
  class: z.enum(SECURITY_INCIDENT_CLASSES),
  /** For your own people; no draft uses it. */
  title: words(3, 200),
  certInCategory: z.enum(CERT_IN_INCIDENT_CATEGORIES).optional(),
  /** Categories of data, as codes such as `CONTACT_DETAILS`; empty when none is known. */
  affectedData: DataCodes.default([]),
  /** When it happened, as far as it is known. */
  occurredAt: At.optional(),
  /** What is known, what is not, and what was done about it. Never a person's name. */
  known: words(3, 4000),
  notKnown: words(3, 4000).optional(),
  done: words(3, 4000).optional(),
  /** Who sees to it: a user's id or a role such as `ORG_ADMIN`, never somebody's name (PR-FBX-922). */
  owner: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_:.-]{1,127}$/, "a user's id or a role")
    .optional(),
};

export const IncidentInput = z.strictObject({
  /** When somebody in your organisation, or a system of yours, first noticed it. The clocks start here. */
  noticedAt: At,
  ...State,
});
export type IncidentInput = z.infer<typeof IncidentInput>;

export const IncidentUpdate = z
  .strictObject({
    severity: State.severity.optional(),
    class: State.class.optional(),
    title: State.title.optional(),
    certInCategory: State.certInCategory,
    affectedData: DataCodes.optional(),
    occurredAt: State.occurredAt,
    known: State.known.optional(),
    notKnown: State.notKnown,
    done: State.done,
    owner: State.owner,
    status: z.enum(SECURITY_INCIDENT_STATUSES).optional(),
    /** Only an earlier time: a clock never gets more time. */
    noticedAt: At.optional(),
    /** The times of facts that a clock counts from, such as `resolved`. Later, also only an earlier one. */
    facts: z.record(Code, At).optional(),
  })
  .refine((u) => Object.values(u).some((v) => v !== undefined), "an update says something");
export type IncidentUpdate = z.infer<typeof IncidentUpdate>;

/** Who was told, as a person writes it down after telling them. */
export const IncidentTold = z.strictObject({
  /** The clock that this answers; left out for somebody else who was told, such as an insurer. */
  clock: Code.optional(),
  /** An office or a group, never somebody's name. */
  to: words(2, 200),
  at: At,
  how: z.enum(["PORTAL", "EMAIL", "LETTER", "PHONE", "IN_APP", "SMS", "IN_PERSON", "OTHER"]),
  /** The number of their receipt, or of your letter. */
  reference: words(1, 200).optional(),
  /** How many people or clients, where it went to many. */
  count: z.number().int().min(1).max(1_000_000_000).optional(),
  /** False: there are more to tell, so the clock goes on. */
  complete: z.boolean().default(true),
  /** The text as it was sent. */
  text: words(3, 20_000).optional(),
});
export type IncidentTold = z.infer<typeof IncidentTold>;

/** A clock that does not count for this incident, and why. A second person confirms it. */
export const IncidentNotNeeded = z.strictObject({
  clocks: z.array(Code).min(1).max(50).refine(once, "a clock is named once"),
  why: words(10, 1000),
});
export type IncidentNotNeeded = z.infer<typeof IncidentNotNeeded>;

export const IncidentTakenBack = z.strictObject({ why: words(3, 1000) });

/** One entry of the record. An entry is never changed; a later one corrects it. */
export type IncidentEntry = { id: string; seq: number; at: string; by: string } & (
  | { kind: "opened"; body: IncidentInput & { clocks: IncidentClock[] }; ref: null }
  | { kind: "update"; body: IncidentUpdate; ref: null }
  | { kind: "told"; body: IncidentTold; ref: null }
  | { kind: "not_needed"; body: IncidentNotNeeded; ref: null }
  /** Of the entry `ref`: its `not_needed`, or its `told`. */
  | { kind: "confirmed"; body: Record<string, never>; ref: string }
  | { kind: "taken_back"; body: { why: string }; ref: string }
);

// ---- the record as it stands -------------------------------------------------------------------------

export interface IncidentClockView {
  clock: IncidentClock;
  /**
   * `waiting`: what it counts from has not happened. `now`: without delay, or its last day cannot be
   * worked out. `running`, `overdue`; `told`; `not_needed`: two people said so.
   */
  state: "waiting" | "now" | "running" | "overdue" | "told" | "not_needed";
  dueAt: string | null;
  toldAt: string | null;
  /** Told after `dueAt`. */
  late: boolean;
  /** False: the duty begins later than the incident was noticed. */
  inForce: boolean;
  /** Somebody asked that it does not count, and a second person has not confirmed it. */
  asked: { entryId: string; by: string; why: string } | null;
}

export interface IncidentToldView extends IncidentTold {
  entryId: string;
  by: string;
  takenBack: boolean;
}

export interface IncidentView {
  id: string;
  number: string;
  noticedAt: string;
  occurredAt: string | null;
  severity: IncidentInput["severity"];
  class: IncidentInput["class"];
  certInCategory: IncidentInput["certInCategory"] | null;
  status: (typeof SECURITY_INCIDENT_STATUSES)[number];
  title: string;
  affectedData: string[];
  known: string;
  notKnown: string | null;
  done: string | null;
  /** Who sees to it: a user's id or a role; null while nobody does. */
  owner: string | null;
  facts: Record<string, string>;
  /** In the order in which they are due; those that are done come last. */
  clocks: IncidentClockView[];
  told: IncidentToldView[];
  entries: IncidentEntry[];
}

const HOUR = 3_600_000;
const iso = (t: string | number) => new Date(t).toISOString();
const endOfDay = (day: string) => iso(`${day}T23:59:59.999+05:30`);

/** When a clock ends that began at `from`; null for "without delay". */
export function incidentDueAt(
  within: IncidentClock["within"],
  from: string,
  calendar?: BusinessCalendar,
): string | null {
  if (!within) return null;
  const t = Date.parse(from);
  if (within.unit === "minutes") return iso(t + within.count * 60_000);
  if (within.unit === "hours") return iso(t + within.count * HOUR);
  return endOfDay(
    lastDay(
      localDay(new Date(t)),
      { count: within.count, unit: within.unit },
      { firstDay: "excluded", ...(calendar ? { calendar } : {}) },
    ).on,
  );
}

const earlier = (a: string | undefined, b: string) =>
  a !== undefined && Date.parse(a) <= Date.parse(b) ? a : b;

/** The incident as its entries say, at `now`. */
export function incidentView(
  o: { id: string; number: string; entries: readonly IncidentEntry[] },
  at: { now: Date; calendar?: BusinessCalendar },
): IncidentView {
  const entries = [...o.entries].sort((a, b) => a.seq - b.seq);
  const first = entries[0];
  if (first?.kind !== "opened") throw new RangeError("the record begins with its opening");
  const { clocks, ...opened } = first.body;
  const v = {
    ...opened,
    status: "OPEN" as IncidentView["status"],
    noticedAt: iso(opened.noticedAt),
  };
  const facts: Record<string, string> = {};
  const classes = new Set<string>([opened.class]);
  const confirmed = new Set<string>();
  const back = new Set<string>();
  for (const e of entries) {
    if (e.kind === "confirmed") confirmed.add(e.ref);
    if (e.kind === "taken_back") back.add(e.ref);
    if (e.kind !== "update") continue;
    const { noticedAt, facts: more, ...rest } = e.body;
    Object.assign(v, Object.fromEntries(Object.entries(rest).filter(([, x]) => x !== undefined)));
    if (noticedAt) v.noticedAt = iso(earlier(noticedAt, v.noticedAt));
    for (const [k, t] of Object.entries(more ?? {}))
      facts[k] = iso(Object.hasOwn(facts, k) ? earlier(t, facts[k]!) : t);
    classes.add(v.class);
  }
  const told = entries.flatMap((e) =>
    e.kind === "told"
      ? [{ ...e.body, at: iso(e.body.at), entryId: e.id, by: e.by, takenBack: back.has(e.id) }]
      : [],
  );
  const now = at.now.getTime();
  const noticedOn = localDay(new Date(v.noticedAt));
  const views = clocks
    // A clock that ran once goes on when the class changes: only two people end it.
    .filter((c) => !c.classes || c.classes.some((x) => classes.has(x)))
    .map((clock): IncidentClockView => {
      const from =
        clock.countsFrom === "noticed"
          ? v.noticedAt
          : Object.hasOwn(facts, clock.countsFrom)
            ? facts[clock.countsFrom]!
            : null;
      let dueAt: string | null = null;
      if (from)
        try {
          dueAt = incidentDueAt(clock.within, from, at.calendar);
        } catch (e) {
          // No calendar, or one without that year: it must be done now, not be forgotten.
          if (!(e instanceof CalendarError)) throw e;
        }
      const toldAt =
        told
          .filter((t) => t.clock === clock.id && t.complete && !t.takenBack)
          .map((t) => t.at)
          .sort()[0] ?? null;
      const no = entries.filter(
        (e) => e.kind === "not_needed" && e.body.clocks.includes(clock.id) && !back.has(e.id),
      );
      const ended = no.some((e) => confirmed.has(e.id));
      const open = no.filter((e) => !confirmed.has(e.id)).at(-1);
      return {
        clock,
        state: toldAt
          ? "told"
          : ended
            ? "not_needed"
            : !from
              ? "waiting"
              : dueAt === null
                ? "now"
                : now > Date.parse(dueAt)
                  ? "overdue"
                  : "running",
        dueAt,
        toldAt,
        late: toldAt !== null && dueAt !== null && Date.parse(toldAt) > Date.parse(dueAt),
        inForce: !clock.inForceFrom || noticedOn >= clock.inForceFrom,
        asked:
          open?.kind === "not_needed" && !ended && !toldAt
            ? { entryId: open.id, by: open.by, why: open.body.why }
            : null,
      };
    });
  const rank = (c: IncidentClockView) =>
    c.state === "told" || c.state === "not_needed"
      ? 3
      : c.state === "waiting"
        ? 2
        : c.state === "now"
          ? 0
          : 1;
  views.sort(
    (a, b) =>
      rank(a) - rank(b) || ((a.dueAt ?? "") < (b.dueAt ?? "") ? -1 : a.dueAt === b.dueAt ? 0 : 1),
  );
  return {
    id: o.id,
    number: o.number,
    noticedAt: v.noticedAt,
    occurredAt: v.occurredAt ? iso(v.occurredAt) : null,
    severity: v.severity,
    class: v.class,
    certInCategory: v.certInCategory ?? null,
    status: v.status,
    title: v.title,
    affectedData: v.affectedData,
    known: v.known,
    notKnown: v.notKnown ?? null,
    done: v.done ?? null,
    owner: v.owner ?? null,
    facts,
    clocks: views,
    told,
    entries,
  };
}

/** What still has to be told or decided. An incident is closed only when nothing is left. */
export const incidentOpenClocks = (v: Pick<IncidentView, "clocks">): IncidentClockView[] =>
  v.clocks.filter((c) => c.state !== "told" && c.state !== "not_needed");

// ---- drafts --------------------------------------------------------------------------------------------

export interface IncidentDraftTemplate {
  /** The clocks that it is meant for. */
  clocks: readonly string[];
  subject: string;
  body: string;
}

/**
 * Drafts to begin with, for the clocks above; `[OWNER-DECIDED 30 Dec 2026, on research]`. They list the facts in the order in
 * which they are usually asked for. CERT-In and the Board have forms of their own: this is what to put in.
 * `{{name}}` is filled from the record or from what you give; the rest stays as something to fill in.
 */
export const INCIDENT_DRAFTS: Readonly<
  Record<"certIn" | "board" | "boardReport" | "people" | "client", IncidentDraftTemplate>
> = Object.freeze({
  certIn: {
    clocks: ["cert_in"],
    subject: "Report of a cyber incident: {{number}}",
    body: `Reported by: {{organisation}}
Contact point: {{contact}}
Our reference: {{number}}

Type of incident: {{cert_in_category}}
Happened at: {{occurred_at}}
Noticed at: {{noticed_at}}
Systems affected, with address and place: {{systems}}

What is known: {{known}}
What is not known yet: {{not_known}}
What was done: {{done}}`,
  },
  board: {
    clocks: ["dp_board"],
    subject: "First notice of a personal data breach: {{number}}",
    body: `From: {{organisation}}
Contact: {{contact}}
Our reference: {{number}}

What happened, and how far it reaches: {{known}}
When it happened: {{occurred_at}}
When we noticed it: {{noticed_at}}
Where: {{place}}
Kinds of data: {{affected_data}}
Number of people: {{people_count}}
What it may mean for them: {{consequences}}

What is not known yet: {{not_known}}`,
  },
  boardReport: {
    clocks: ["dp_board_report"],
    subject: "Detailed report of a personal data breach: {{number}}",
    body: `From: {{organisation}}
Contact: {{contact}}
Our reference: {{number}}

What happened, brought up to date: {{known}}
When it happened: {{occurred_at}}
When we noticed it: {{noticed_at}}
Kinds of data: {{affected_data}}
Number of people: {{people_count}}

The facts and reasons that led to it: {{cause}}
What was done, or will be done, against the harm: {{done}}
What is known about who caused it: {{who}}
What will keep it from happening again: {{prevention}}
How and when the people affected were told: {{people_told}}

What is not known yet: {{not_known}}`,
  },
  people: {
    clocks: ["people"],
    subject: "Important: a security incident affecting your data",
    body: `We are writing because something happened that affects your data with {{organisation}}.

What happened: {{known}}
When: {{occurred_at}}
The data involved: {{affected_data}}
What it may mean for you: {{consequences}}

What we did: {{done}}
What you can do now: {{what_you_can_do}}

If you have a question, write to {{contact}} and give the reference {{number}}.`,
  },
  client: {
    clocks: [],
    subject: "A security incident that affects you: {{number}}",
    body: `From: {{organisation}}
Contact: {{contact}}
Our reference: {{number}}

We noticed it at: {{noticed_at}}
Kind of incident: {{class}}
Kinds of data: {{affected_data}}

What is known: {{known}}
What is not known yet: {{not_known}}
What was done: {{done}}

You may have to report this yourself, and your own time may count from the moment at which we noticed it.`,
  },
});

const inIndia = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "long",
  timeStyle: "short",
  hour12: false,
});
const plain = (code: string) => code.toLowerCase().replaceAll("_", " ");

export interface IncidentDraft {
  subject: string;
  body: string;
  /** What is still to be filled in. */
  missing: string[];
}

/**
 * A draft from the record. `fill` gives what the record does not know, such as `organisation` and
 * `contact`, and comes before the record. Nothing is sent and nothing is stored: a person reads it,
 * completes it, sends it, and then writes down whom they told.
 */
export function incidentDraft(
  t: Pick<IncidentDraftTemplate, "subject" | "body">,
  v: IncidentView,
  fill: Readonly<Record<string, string | undefined>> = {},
): IncidentDraft {
  const time = (x: string | null) => (x ? `${inIndia.format(new Date(x))} IST` : undefined);
  const record: Record<string, string | undefined> = {
    number: v.number,
    noticed_at: time(v.noticedAt),
    occurred_at: time(v.occurredAt),
    class: plain(v.class),
    cert_in_category: v.certInCategory ? plain(v.certInCategory) : undefined,
    affected_data: v.affectedData.length ? v.affectedData.map(plain).join(", ") : undefined,
    known: v.known,
    not_known: v.notKnown ?? undefined,
    done: v.done ?? undefined,
  };
  const missing = new Set<string>();
  const put = (text: string) =>
    text.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_, name: string) => {
      const x =
        (Object.hasOwn(fill, name) && fill[name]) || (Object.hasOwn(record, name) && record[name]);
      if (x) return x;
      missing.add(name);
      return `[fill in: ${name.replaceAll("_", " ")}]`;
    });
  return { subject: put(t.subject), body: put(t.body), missing: [...missing] };
}

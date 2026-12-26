// The notification centre and the notification preferences (owner question #312, R1-D-511; plan
// R1-fbx-15 §6.4). Server components; without script too the centre is a `<details>` disclosure opened
// from the top bar's bell (the summary is the bell, written as `IconButton` is), never a modal and
// never a menu, as its items carry a date and a state besides their name. Each item is a whole-row
// `ListRow` link to the record it is about; unread items carry a "New" chip (text beside the
// colour); "Mark all read" posts to the product's action. The preferences form lists the
// catalogue's classes with a checkbox per channel: in-app is locked on for action items (the
// maker-checker classes), email stays off and says why until the product's mail relay is live,
// and quiet hours and the digest time are the person's stored `ntf.quiet_hours` and
// `ntf.user.digest_time`. The product supplies every label of its own, every link and every
// value; no inline styles.
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { BlockList, DateDisplay, ListRow, StatusChip } from "./blocks.js";
import { Button, CheckboxField, Field } from "./forms.js";
import { CountText } from "./nav-label.js";
import { DisclosureKeys } from "./overlay-client.js";
import { EmptyState } from "./states.js";

const en = messages("en-IN");

/** One in-app message, as `NotifyService.inapp` returns it. */
export interface NotificationItem {
  id: string;
  title: string;
  /**
   * Where the row goes: the record, or a product route that marks the message read and then
   * redirects to it (`/notifications/{id}/open`), so opening an item also reads it.
   */
  href: string;
  createdAt: Date | string;
  readAt: Date | string | null;
  /** One short line under the title. */
  description?: string;
}

export interface NotificationCentreProps {
  items: readonly NotificationItem[];
  /** `NotifyService.unreadCount`: the badge, and whether "Mark all read" shows. */
  unread: number;
  /** The bell's decorative icon. */
  icon: ReactNode;
  /** Where "Mark all read" posts (the product calls `markAllRead` and comes back). */
  markAllReadAction: string;
  /** A hidden field the product's form handling needs (a CSRF token), posted with the form. */
  csrf?: { name: string; value: string };
  /** The full list, when the product has one. */
  allHref?: string;
  /** The person's time zone for the dates (IANA); the platform's default otherwise. */
  timeZone?: string;
  id?: string;
  t?: Messages;
}

/** The panel the bell opens: unread first, newest first within each. */
export function NotificationCentre(p: NotificationCentreProps) {
  const t = p.t ?? en;
  const id = p.id ?? "notifications";
  const label = t.t("ui.notify.title");
  const sorted = [...p.items].sort(
    (a, b) =>
      Number(a.readAt !== null) - Number(b.readAt !== null) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  return (
    <details className="ibx-notify" id={id}>
      <summary className="ibx-iconbutton ibx-notify__bell">
        <span className="ibx-nav-icon" aria-hidden="true">
          {p.icon}
        </span>
        <span className="ibx-visually-hidden">{label}</span>
        {p.unread > 0 ? (
          <span className="ibx-iconbutton__badge">
            <CountText count={p.unread} t={t} kind="new" />
          </span>
        ) : null}
      </summary>
      <section className="ibx-notify__panel" aria-labelledby={`${id}-h`}>
        <div className="ibx-notify__head">
          <h2 className="ibx-notify__heading" id={`${id}-h`}>
            {label}
          </h2>
          {p.unread > 0 ? (
            <form method="post" action={p.markAllReadAction} className="ibx-notify__mark">
              {p.csrf ? <input type="hidden" name={p.csrf.name} value={p.csrf.value} /> : null}
              <Button type="submit" variant="ghost" name="intent" value="mark_all_read" t={t}>
                {t.t("ui.notify.mark_all_read")}
              </Button>
            </form>
          ) : null}
        </div>
        {sorted.length === 0 ? (
          <EmptyState purpose={t.t("ui.notify.empty")} t={t} />
        ) : (
          <BlockList label={label}>
            {sorted.map((n) => (
              <ListRow
                key={n.id}
                href={n.href}
                title={n.title}
                {...(n.readAt === null
                  ? {
                      className: "ibx-notify__item--unread",
                      status: <StatusChip tone="info">{t.t("ui.notify.unread")}</StatusChip>,
                    }
                  : {})}
                {...(n.description ? { description: n.description } : {})}
                aside={
                  <DateDisplay
                    date={n.createdAt}
                    {...(p.timeZone ? { timeZone: p.timeZone } : {})}
                  />
                }
                t={t}
              />
            ))}
          </BlockList>
        )}
        {p.allHref ? (
          <p className="ibx-notify__all">
            <a href={p.allHref}>{t.t("ui.notify.see_all")}</a>
          </p>
        ) : null}
      </section>
      <DisclosureKeys within={id} />
    </details>
  );
}

export type NotificationChannel = "inapp" | "email" | "sms" | "whatsapp" | "push";
const CHANNEL_ORDER: readonly NotificationChannel[] = ["inapp", "email", "sms", "whatsapp", "push"];

/** One catalogue class as the form shows it. */
export interface NotificationPreferenceClass {
  id: string;
  /** The class's name for people ("Request decided"); from its help entry. */
  label: string;
  helpKey: string;
  /** The channels the class can use (after the organisation's routing), in any order. */
  channels: readonly NotificationChannel[];
  /** Mandatory: at least one channel stays on (IPB-NTF-001). */
  mandatory?: boolean;
  /** An action item (a maker-checker class): in-app is locked on (R1-D-511). */
  actionItem?: boolean;
  /** Table layout: the heading this class stands under, in the order the headings first appear. */
  group?: string;
}

export interface NotificationPreferencesProps {
  classes: readonly NotificationPreferenceClass[];
  /** The person's `ntf.user.channels`: a channel is on unless set to false. */
  value: Readonly<Record<string, Readonly<Partial<Record<NotificationChannel, boolean>>>>>;
  /** `ntf.quiet_hours`, `"HH:MM-HH:MM"`. */
  quietHours: string;
  /** `ntf.user.digest_time`, `"HH:MM"`. */
  digestTime: string;
  /** False until the product's mail relay is live (`int.email.smtp.enabled`): email stays off. */
  emailAvailable: boolean;
  action: string;
  csrf?: { name: string; value: string };
  /** A field's error, by field name (`quiet_from`, `quiet_to`, `digest_time`, `class.<id>`). */
  errors?: Readonly<Record<string, string>>;
  /** `cards` (default): a box per class. `table`: a row per class, a column per channel (PR-FBX-1006). */
  layout?: "cards" | "table";
  id?: string;
  t?: Messages;
}

type PreferenceBody = { p: NotificationPreferencesProps; id: string; t: Messages };

/** One box per class, each with its own notes (the default). */
function PreferenceCards({ p, id, t }: PreferenceBody) {
  return (
    <>
      {p.classes.map((c) => {
        const chosen = p.value[c.id] ?? {};
        const channels = CHANNEL_ORDER.filter((ch) => c.channels.includes(ch));
        const error = p.errors?.[`class.${c.id}`];
        return (
          <fieldset
            key={c.id}
            className="ibx-notify-prefs__class"
            data-help-key={c.helpKey}
            aria-describedby={error ? `${id}-${c.id}-error` : undefined}
          >
            <legend className="ibx-notify-prefs__legend">{c.label}</legend>
            {error ? (
              <p className="ibx-field__error" id={`${id}-${c.id}-error`}>
                {error}
              </p>
            ) : null}
            <div className="ibx-notify-prefs__channels">
              {channels.map((ch) => {
                const name = `ch.${c.id}.${ch}`;
                const box = `${id}-${c.id}-${ch}`.replace(/[^A-Za-z0-9_-]/g, "-");
                if (ch === "inapp" && c.actionItem)
                  return (
                    <CheckboxField
                      key={ch}
                      id={box}
                      name={name}
                      label={t.t(`ui.notify.channel.${ch}`)}
                      helpKey={c.helpKey}
                      checked
                      disabledReason={t.t("ui.notify.locked_action_item")}
                      postWhenDisabled
                    />
                  );
                if (ch === "email" && !p.emailAvailable)
                  return (
                    <CheckboxField
                      key={ch}
                      id={box}
                      name={name}
                      label={t.t(`ui.notify.channel.${ch}`)}
                      helpKey={c.helpKey}
                      checked={false}
                      disabledReason={t.t("ui.notify.email_unavailable")}
                    />
                  );
                return (
                  <CheckboxField
                    key={ch}
                    id={box}
                    name={name}
                    label={t.t(`ui.notify.channel.${ch}`)}
                    helpKey={c.helpKey}
                    checked={chosen[ch] !== false}
                  />
                );
              })}
            </div>
            {c.mandatory ? <p className="ibx-field__hint">{t.t("ui.notify.mandatory")}</p> : null}
          </fieldset>
        );
      })}
    </>
  );
}

const domId = (...parts: string[]) => parts.join("-").replace(/[^A-Za-z0-9_-]/g, "-");

/**
 * A row per class and a column per channel (PR-FBX-1006). Each checkbox takes its name from its row
 * and column headings, so it reads "Mentions Email"; the notes stand once, above the table.
 */
function PreferenceTable({ p, id, t }: PreferenceBody) {
  const columns = CHANNEL_ORDER.filter((ch) => p.classes.some((c) => c.channels.includes(ch)));
  const groups = new Map<string, NotificationPreferenceClass[]>();
  for (const c of p.classes) {
    const g = c.group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const emailOff = columns.includes("email") && !p.emailAvailable;
  const cell = (c: NotificationPreferenceClass, ch: NotificationChannel): ReactNode => {
    if (!c.channels.includes(ch))
      return (
        <>
          <span aria-hidden="true">–</span>
          <span className="ibx-visually-hidden">{t.t("ui.notify.not_used")}</span>
        </>
      );
    const box = domId(id, c.id, ch);
    const name = `ch.${c.id}.${ch}`;
    const locked = ch === "inapp" && c.actionItem === true;
    const unavailable = ch === "email" && emailOff;
    const error = p.errors?.[`class.${c.id}`] ? domId(id, c.id, "error") : undefined;
    const described = [
      locked ? `${box}-reason` : undefined,
      unavailable ? `${id}-email-note` : undefined,
      error,
    ].filter(Boolean);
    return (
      <>
        <label className="ibx-notify-prefs__tick" htmlFor={box}>
          <input
            className="ibx-check__input"
            type="checkbox"
            id={box}
            name={name}
            value="yes"
            defaultChecked={locked || (!unavailable && p.value[c.id]?.[ch] !== false)}
            disabled={locked || unavailable || undefined}
            aria-labelledby={`${domId(id, c.id, "row")} ${domId(id, "col", ch)}`}
            aria-describedby={described.join(" ") || undefined}
            aria-invalid={error ? true : undefined}
            data-help-key={c.helpKey}
          />
        </label>
        {locked ? (
          <>
            <span className="ibx-notify-prefs__always" id={`${box}-reason`}>
              {t.t("ui.notify.always_on")}
            </span>
            <input type="hidden" name={name} value="yes" />
          </>
        ) : null}
      </>
    );
  };
  return (
    <>
      {emailOff ? (
        <p className="ibx-field__hint" id={`${id}-email-note`}>
          {t.t("ui.notify.email_unavailable")}
        </p>
      ) : null}
      {p.classes.some((c) => c.mandatory) ? (
        <p className="ibx-field__hint">{t.t("ui.notify.mandatory")}</p>
      ) : null}
      <div className="ibx-table-wrap">
        <table className="ibx-table ibx-notify-prefs__table">
          <caption className="ibx-visually-hidden">{t.t("ui.notify.title")}</caption>
          <thead>
            <tr>
              <th scope="col">{t.t("ui.notify.class_heading")}</th>
              {columns.map((ch) => (
                <th key={ch} scope="col" id={domId(id, "col", ch)}>
                  {t.t(`ui.notify.channel.${ch}`)}
                </th>
              ))}
            </tr>
          </thead>
          {[...groups].map(([group, classes]) => (
            <tbody key={group}>
              {group ? (
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={columns.length + 1}
                    className="ibx-notify-prefs__group"
                  >
                    {group}
                  </th>
                </tr>
              ) : null}
              {classes.map((c) => {
                const error = p.errors?.[`class.${c.id}`];
                return (
                  <tr key={c.id} data-help-key={c.helpKey}>
                    <th scope="row">
                      <span id={domId(id, c.id, "row")}>{c.label}</span>
                      {c.mandatory ? (
                        <span className="ibx-notify-prefs__required">
                          {t.t("ui.notify.required")}
                        </span>
                      ) : null}
                      {error ? (
                        <span className="ibx-field__error" id={domId(id, c.id, "error")}>
                          {error}
                        </span>
                      ) : null}
                    </th>
                    {columns.map((ch) => (
                      <td key={ch}>{cell(c, ch)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

/**
 * The person's choices per class. Posts `ch.<class>.<channel>=yes` for each ticked channel and nothing for
 * the others, so read a posted name as ticked, whatever its value (a
 * locked in-app box posts through a hidden field), `quiet_from`, `quiet_to` and `digest_time`.
 */
export function NotificationPreferences(p: NotificationPreferencesProps) {
  const t = p.t ?? en;
  const id = p.id ?? "notify-prefs";
  const [from = "", to = ""] = p.quietHours.split("-");
  return (
    <form method="post" action={p.action} className="ibx-notify-prefs" id={id} noValidate>
      {p.csrf ? <input type="hidden" name={p.csrf.name} value={p.csrf.value} /> : null}
      {p.layout === "table" ? (
        <PreferenceTable p={p} id={id} t={t} />
      ) : (
        <PreferenceCards p={p} id={id} t={t} />
      )}
      <fieldset className="ibx-notify-prefs__timing">
        <legend className="ibx-notify-prefs__legend">{t.t("ui.notify.quiet_hours")}</legend>
        <p className="ibx-field__hint">{t.t("ui.notify.quiet_hours_hint")}</p>
        <Field
          id={`${id}-quiet-from`}
          name="quiet_from"
          type="time"
          label={t.t("ui.notify.quiet_from")}
          helpKey="hlp.notify.quiet_hours"
          required
          defaultValue={from}
          error={p.errors?.quiet_from}
          t={t}
        />
        <Field
          id={`${id}-quiet-to`}
          name="quiet_to"
          type="time"
          label={t.t("ui.notify.quiet_to")}
          helpKey="hlp.notify.quiet_hours"
          required
          defaultValue={to}
          error={p.errors?.quiet_to}
          t={t}
        />
        <Field
          id={`${id}-digest`}
          name="digest_time"
          type="time"
          label={t.t("ui.notify.digest_time")}
          hint={t.t("ui.notify.digest_hint")}
          helpKey="hlp.notify.digest"
          required
          defaultValue={p.digestTime}
          error={p.errors?.digest_time}
          t={t}
        />
      </fieldset>
      <div className="ibx-notify-prefs__actions">
        <Button type="submit" variant="primary" t={t}>
          {t.t("ui.notify.save")}
        </Button>
      </div>
    </form>
  );
}

// NotificationCentre and NotificationPreferences, server-rendered (R1-D-511). Browser checks (axe in
// four themes, the bell's keys, the stretched row link, 390 px) are in
// `__tests__/notify.browser.test.ts`.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { messages } from "../i18n/messages.js";
import { DRAFT_TRANSLATIONS } from "../i18n/drafts.js";
import { NotificationCentre, NotificationPreferences } from "./notifications.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const item = (id: string, readAt: string | null, createdAt = "2026-12-21T05:30:00Z") => ({
  id,
  title: `Item ${id}`,
  href: `/n/${id}`,
  createdAt,
  readAt,
});

describe("NotificationCentre (owner question #312)", () => {
  it("is a disclosure from the bell with the count, unread first, each row one link", () => {
    const out = html(
      <NotificationCentre
        icon={<svg />}
        unread={2}
        markAllReadAction="/read-all"
        csrf={{ name: "csrf", value: "tok" }}
        items={[
          item("a", "2026-12-21T06:00:00Z", "2026-12-21T07:00:00Z"),
          item("b", null, "2026-12-20T05:00:00Z"),
          item("c", null, "2026-12-21T05:00:00Z"),
        ]}
      />,
    );
    expect(out).toMatch(
      /^<details class="ibx-notify" id="notifications"><summary class="ibx-iconbutton ibx-notify__bell">/,
    );
    expect(out).toContain('<span class="ibx-visually-hidden">Notifications</span>');
    expect(out).toContain("2 new");
    expect(out).not.toContain("<dialog");
    expect(out).not.toContain('role="menu"');
    const order = [...out.matchAll(/href="\/n\/([a-c])"/g)].map((m) => m[1]);
    expect(order).toEqual(["c", "b", "a"]);
    expect(out.match(/ibx-notify__item--unread/g)).toHaveLength(2);
    expect(out.match(/>New</g)).toHaveLength(2);
    const form = out.match(/<form[^>]*ibx-notify__mark[^>]*>/)?.[0] ?? "";
    expect(form).toContain('method="post"');
    expect(form).toContain('action="/read-all"');
    expect(out).toContain('<input type="hidden" name="csrf" value="tok"/>');
    expect(out).toContain("Mark all read");
  });
  it("shows the empty state and no Mark all read when nothing is unread", () => {
    const out = html(
      <NotificationCentre icon={<svg />} unread={0} markAllReadAction="/read-all" items={[]} />,
    );
    expect(out).toContain("ibx-state--empty");
    expect(out).toContain("You have no notifications.");
    expect(out).not.toContain("Mark all read");
    expect(out).not.toContain("ibx-iconbutton__badge");
  });
});

describe("NotificationPreferences (owner question #312, @IPB-07-AT-22)", () => {
  const classes = [
    {
      id: "approval.decided",
      label: "Request decided",
      helpKey: "hlp.notify.approval.decided",
      channels: ["email", "inapp"] as const,
      mandatory: true,
      actionItem: true,
    },
    {
      id: "inbox.mention",
      label: "Mentions",
      helpKey: "hlp.notify.inbox.mention",
      channels: ["inapp", "email"] as const,
    },
  ];
  it("locks in-app on for an action item and posts it; email off with its reason until the relay", () => {
    const out = html(
      <NotificationPreferences
        classes={classes}
        value={{ "inbox.mention": { inapp: false } }}
        quietHours="21:00-08:00"
        digestTime="08:30"
        emailAvailable={false}
        action="/prefs"
      />,
    );
    expect(out).toContain("<legend");
    const locked =
      out.match(/<input[^>]*id="notify-prefs-approval-decided-inapp"[^>]*>/)?.[0] ?? "";
    expect(locked).toContain('checked=""');
    expect(locked).toContain('disabled=""');
    expect(out).toContain('<input type="hidden" name="ch.approval.decided.inapp" value="yes"/>');
    expect(out).toContain("Always on: this is something you need to act on.");
    expect(out.match(/Not available yet: email starts/g)).toHaveLength(2);
    expect(out).not.toMatch(/name="ch\.inbox\.mention\.inapp"[^>]*checked/);
    expect(out).toContain('type="time"');
    expect(out).toContain('value="21:00"');
    expect(out).toContain('value="08:00"');
    expect(out).toContain('value="08:30"');
    expect(out).toContain("Required: at least one channel stays on.");
    // In-app is listed first whatever order the class gives.
    expect(out.indexOf("approval-decided-inapp")).toBeLessThan(
      out.indexOf("approval-decided-email"),
    );
  });
  it("lets email be chosen once the relay is live", () => {
    const out = html(
      <NotificationPreferences
        classes={classes}
        value={{ "inbox.mention": { email: false } }}
        quietHours="22:00-07:00"
        digestTime="09:00"
        emailAvailable
        action="/prefs"
      />,
    );
    expect(out).not.toContain("Not available yet");
    expect(out).toMatch(/name="ch\.approval\.decided\.email"[^>]*checked=""/);
    expect(out).not.toMatch(/name="ch\.inbox\.mention\.email"[^>]*checked=""/);
  });
  it("has every string in Hindi, listed as a draft", () => {
    const hi = messages("hi-IN");
    const en = messages("en-IN");
    for (const k of DRAFT_TRANSLATIONS["hi-IN"]!.filter((x) => x.startsWith("ui.notify.")))
      expect(hi.t(k)).not.toBe(en.t(k));
    expect(DRAFT_TRANSLATIONS["hi-IN"]!.filter((x) => x.startsWith("ui.notify."))).toHaveLength(20);
  });
});

// R3 (R1-D-489; FinbyxCl PR-FBX-988): the confirmation dialog, toasts, the autosave chip, the
// stepper, settings rows, the maker-checker review, effective-dated history, the activity timeline,
// the Vidhi panel and the file drop zone as server markup. The browser checks are in
// `__tests__/r3.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ActivityTimeline,
  AutosaveChip,
  ChangeReview,
  COMPONENT_CSS,
  ConfirmDialog,
  EffectiveDatedHistory,
  FileDrop,
  messages,
  SettingsRow,
  Stepper,
  Toast,
  ToastRegion,
  VidhiPanel,
  WORKBENCH_CSS,
} from "../index.js";
import { BASE_MESSAGE_KEYS, baseCatalogue } from "../i18n/messages.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("R3 components", () => {
  it("ConfirmDialog: an open dialog named by its question, the consequence as its description, Cancel focused when destructive", () => {
    const out = html(
      <ConfirmDialog
        id="wo"
        title="Write off FBX-LN-000912?"
        confirmLabel="Submit write-off for approval"
        action="/loans/912/write-off"
        csrfToken="tok"
        cancelHref="/loans/912"
        returnFocusId="write-off"
        destructive
      >
        <p>This posts a write-off to the ledger. The record itself is permanent.</p>
      </ConfirmDialog>,
    );
    expect(out).toContain(
      '<dialog class="ibx-dialog ibx-dialog--destructive" id="wo" aria-labelledby="wo-title" aria-describedby="wo-body" open="">',
    );
    expect(out).toContain(
      '<h2 class="ibx-dialog__title" id="wo-title">Write off FBX-LN-000912?</h2>',
    );
    expect(out).toContain(
      '<form class="ibx-dialog__actions" action="/loans/912/write-off" method="post">',
    );
    expect(out).toContain('<input type="hidden" name="csrf" value="tok"/>');
    expect(out).toContain(
      '<a class="ibx-button ibx-button--secondary" href="/loans/912#write-off" data-ibx-close="" data-ibx-autofocus="">Cancel</a>',
    );
    expect(out).toContain(
      '<button type="submit" class="ibx-button ibx-button--danger">Submit write-off for approval</button>',
    );
  });

  it("ConfirmDialog: a non-destructive confirmation focuses its primary button", () => {
    const out = html(
      <ConfirmDialog title="Submit return?" confirmLabel="Submit" action="/r" cancelHref="/">
        Sent to the regulator.
      </ConfirmDialog>,
    );
    expect(out).toMatch(
      /<a class="ibx-button ibx-button--secondary" href="\/" data-ibx-close="">Cancel<\/a>/,
    );
    expect(out).toContain(
      'class="ibx-button ibx-button--primary" data-ibx-autofocus="">Submit</button>',
    );
  });

  it("Toast: success is a status, failure an alert; the dismiss button only comes with script", () => {
    const ok = html(
      <ToastRegion>
        <Toast tone="success">Return DNBS-02 submitted for sign-off.</Toast>
      </ToastRegion>,
    );
    expect(ok).toContain('<section class="ibx-toasts" aria-label="Notifications">');
    expect(ok).toContain('<div class="ibx-toast ibx-toast--success" role="status">');
    expect(ok).not.toContain("ibx-toast__dismiss");
    const bad = html(
      <Toast tone="error" action={<button type="button">Retry</button>}>
        Could not post receipt. Nothing was saved.
      </Toast>,
    );
    expect(bad).toContain('<div class="ibx-toast ibx-toast--error" role="alert">');
    expect(bad).toContain(
      '<div class="ibx-toast__action"><button type="button">Retry</button></div>',
    );
  });

  it("AutosaveChip: each state in words as a status; Retry only when it failed", () => {
    expect(html(<AutosaveChip state="saved" time="10:42 IST" />)).toBe(
      '<p class="ibx-autosave ibx-autosave--saved" role="status"><span class="ibx-autosave__icon" aria-hidden="true">✓</span>Saved 10:42 IST</p>',
    );
    expect(html(<AutosaveChip state="saving" retry={<button>Retry</button>} />)).not.toContain(
      "Retry",
    );
    expect(html(<AutosaveChip state="failed" retry={<button>Retry</button>} />)).toContain(
      'Not saved.<span class="ibx-autosave__retry"> <button>Retry</button></span>',
    );
    expect(html(<AutosaveChip state="saved" t={messages("hi-IN")} />)).toContain("सहेजा गया");
  });

  it("Stepper: done, current and upcoming in text; the current step is aria-current", () => {
    const out = html(<Stepper steps={["Application", "Underwriting", "Sanction"]} current={1} />);
    expect(out).toContain('<nav class="ibx-stepper" aria-label="Steps">');
    expect(out).toContain(
      '<li class="ibx-stepper__step ibx-stepper__step--done"><span class="ibx-stepper__mark" aria-hidden="true">✓</span><span class="ibx-stepper__name">Application</span><span class="ibx-visually-hidden"> (completed)</span></li>',
    );
    expect(out).toContain(
      'class="ibx-stepper__step ibx-stepper__step--current" aria-current="step"',
    );
    expect(out).toContain("current step");
    expect(out).toContain(
      '<li class="ibx-stepper__step ibx-stepper__step--upcoming"><span class="ibx-stepper__mark" aria-hidden="true">3</span><span class="ibx-stepper__name">Sanction</span></li>',
    );
    expect(() => html(<Stepper steps={["A"]} current={1} />)).toThrow(RangeError);
  });

  it("SettingsRow: a whole-row link with the class as icon and word, the value, the date and a pending chip", () => {
    const out = html(
      <SettingsRow
        title="Processing fee (%)"
        href="/settings/fee"
        description="Applied at sanction; shown in the KFS."
        settingClass="commercial"
        value="1.50"
        effectiveFrom="01-12-2026"
        pending
      />,
    );
    expect(out).toContain('class="ibx-block ibx-row ibx-setting');
    expect(out).toContain('href="/settings/fee"');
    expect(out).toContain(
      '<span class="ibx-setting-class ibx-setting-class--commercial"><span class="ibx-setting-class__icon" aria-hidden="true">✎</span>Commercial</span>',
    );
    expect(out).toContain('<span class="ibx-setting__value">1.50</span>');
    expect(out).toContain("Effective 01-12-2026");
    expect(out).toContain("Pending check");
    expect(
      html(
        <SettingsRow
          title="Cooling-off (days)"
          href="/s/c"
          settingClass="regulatory"
          value="3"
          effectiveFrom="01-04-2026"
        />,
      ),
    ).toContain("Regulatory floor");
  });

  const review = {
    title: "Change awaiting approval: Processing fee (%)",
    changes: [{ label: "Processing fee (%)", before: "1.50", after: "1.75" }],
    effectiveFrom: "01-12-2026",
    consequences: [
      "Applies to sanctions made on or after the effective date.",
      "This entry is never deleted.",
    ],
    maker: { name: "Rohan Verma", at: "30-11-2026 10:42 IST" },
    approve: { action: "/changes/7/approve", csrfToken: "tok" },
    returnTo: { action: "/changes/7/return", csrfToken: "tok" },
  };

  it("ChangeReview: before and after labelled in text, consequences, maker and checker, Approve and Return", () => {
    const out = html(<ChangeReview {...review} />);
    expect(out).toContain('<th scope="col">Before</th><th scope="col">After</th>');
    expect(out).toContain(
      '<tr><th scope="row">Processing fee (%)</th><td class="ibx-review__before">1.50</td><td class="ibx-review__after">1.75</td></tr>',
    );
    expect(out).toContain("Effective from 01-12-2026");
    expect(out).toContain("<li>This entry is never deleted.</li>");
    expect(out).toContain(
      "Maker: Rohan Verma · 30-11-2026 10:42 IST<br/>Checker: awaiting · cannot be the maker",
    );
    expect(out).toContain(
      '<form action="/changes/7/approve" method="post"><input type="hidden" name="csrf" value="tok"/><button class="ibx-button ibx-button--primary" type="submit">Approve</button></form>',
    );
    expect(out).toMatch(
      /<textarea class="ibx-input" id="[^"]+" name="comment" rows="2" required=""><\/textarea>/,
    );
    expect(out).toContain(">Return with comment</button>");
  });

  it("ChangeReview: the maker sees Approve unavailable with the reason, and posts nothing with it", () => {
    const out = html(<ChangeReview {...review} viewerIsMaker />);
    expect(out).toContain("You made this change. A different user must check it.");
    expect(out).toMatch(
      /<button class="ibx-button ibx-button--primary ibx-button--unavailable" type="button" aria-disabled="true"/,
    );
    expect(out).not.toContain('ibx-button--primary" type="submit"');
    const { approve: _a, returnTo: _r, ...rest } = review;
    const checked = html(
      <ChangeReview {...rest} checker={{ name: "Asha Iyer", at: "30-11-2026 11:05 IST" }} />,
    );
    expect(checked).toContain("Checker: Asha Iyer · 30-11-2026 11:05 IST");
    expect(checked).not.toContain("<form");
  });

  it("EffectiveDatedHistory and ActivityTimeline: ordered lists with states in words and machine dates", () => {
    const h = html(
      <EffectiveDatedHistory
        name="Processing fee (%)"
        entries={[
          { effectiveFrom: "01-12-2026", value: "1.75", state: "proposed" },
          { effectiveFrom: "01-04-2026", value: "1.50", state: "current" },
        ]}
      />,
    );
    expect(h).toContain('<ol class="ibx-history" aria-label="History of Processing fee (%)">');
    expect(h).toContain("proposed</span>");
    expect(h).toContain('<span class="ibx-chip ibx-chip--success">');
    const tl = html(
      <ActivityTimeline
        items={[
          {
            id: "1",
            at: "2026-11-30T10:42:00+05:30",
            atText: "30-11-2026 10:42 IST",
            actor: "Vidhi",
            kind: "ai",
            children: "Suggested the NPA review queue.",
          },
          {
            id: "2",
            at: "2026-11-29T09:00:00+05:30",
            atText: "29-11-2026 09:00 IST",
            actor: "Rohan Verma",
            children: "Changed the fee.",
          },
        ]}
      />,
    );
    expect(tl).toContain('<ol class="ibx-timeline" aria-label="Activity">');
    expect(tl).toContain(
      '<span class="ibx-ai-label">AI-generated</span><time class="ibx-timeline__time" dateTime="2026-11-30T10:42:00+05:30">30-11-2026 10:42 IST</time>',
    );
    expect(tl.match(/ibx-ai-label/g)).toHaveLength(1);
  });

  it("VidhiPanel: a complementary region with the AI label, data class and autonomy in text, sources, why and a proposal to approve", () => {
    const out = html(
      <VidhiPanel
        id="vidhi"
        dataClass="Confidential"
        autonomy="Suggest only"
        closeHref="/loans/912"
        returnFocusId="ask-vidhi"
        sources={[
          { label: "Loan ledger, FBX-LN-000912", href: "/loans/912/ledger" },
          { label: "Instrument · paragraph · date" },
        ]}
        why="Days past due crossed 90 on 26-11-2026."
        proposal={{
          text: "Add FBX-LN-000912 to NPA review and notify the Credit Head.",
          approve: { action: "/vidhi/p/1/approve", csrfToken: "tok" },
          dismiss: { action: "/vidhi/p/1/dismiss", csrfToken: "tok" },
        }}
      >
        <p>FBX-LN-000912 crossed 90 days past due on 26-11-2026.</p>
      </VidhiPanel>,
    );
    expect(out).toContain('<aside class="ibx-vidhi" id="vidhi" aria-labelledby="vidhi-title">');
    expect(out).toContain(
      '<p class="ibx-vidhi__meta"><span class="ibx-ai-label">AI-generated</span><span>Data class: Confidential</span><span>Autonomy: Suggest only</span></p>',
    );
    expect(out).toContain('<div class="ibx-vidhi__answer" aria-live="polite">');
    expect(out).toContain(
      '<li><a href="/loans/912/ledger">Loan ledger, FBX-LN-000912</a></li><li>Instrument · paragraph · date</li>',
    );
    expect(out).toContain("<summary>Why this answer?</summary>");
    expect(out).toContain('href="/loans/912#ask-vidhi" data-ibx-close=""');
    expect(out).toContain(
      '<form action="/vidhi/p/1/approve" method="post"><input type="hidden" name="csrf" value="tok"/><button type="submit" class="ibx-button ibx-button--primary">Approve</button></form>',
    );
    expect(out).toContain("AI-generated. Check before relying on it.");
    expect(out).not.toContain("autofocus");
  });

  it("FileDrop: the zone is the label, the input covers it, files listed with their scan state", () => {
    const out = html(
      <FileDrop
        id="proof"
        label="Income proof"
        name="income"
        hint="PDF, up to 10 MB"
        accept=".pdf,application/pdf"
        required
        files={[
          { name: "salary-slip.pdf", size: "1.2 MB", state: "clean" },
          { name: "bank-statement.pdf", size: "3.4 MB", state: "scanning" },
          {
            name: "x.pdf",
            size: "0.1 MB",
            state: "blocked",
            reason: "The file failed the malware scan.",
          },
        ]}
      />,
    );
    expect(out).toContain('<label class="ibx-filedrop__text" for="proof">');
    expect(out).toContain(
      '<input class="ibx-filedrop__input" type="file" id="proof" accept=".pdf,application/pdf" required="" aria-labelledby="proof-label" aria-describedby="proof-hint" name="income"/>',
    );
    expect(out).toContain(
      '<ul class="ibx-filedrop__files" aria-live="polite" aria-label="Income proof: Files">',
    );
    expect(out).toContain("Scanned clean");
    expect(out).toContain("Scanning");
    expect(out).toContain(
      '<span class="ibx-chip ibx-chip--danger"><span class="ibx-chip__icon" aria-hidden="true">✕</span>Blocked</span>',
    );
    expect(out).toContain('<p class="ibx-filedrop__chosen" role="status"></p>');
    const bad = html(<FileDrop id="f" label="Proof" name="p" hint="PDF" error="Choose a PDF." />);
    expect(bad).toContain('aria-describedby="f-hint f-error" aria-invalid="true"');
    expect(bad).toContain("ibx-field--invalid");
  });

  it("has every new key in English and Hindi", () => {
    const hi = baseCatalogue("hi-IN")!;
    for (const k of BASE_MESSAGE_KEYS.filter((k) =>
      /^ui\.(dialog|toast|autosave|stepper|setting|change|history|timeline|vidhi|upload)\./.test(k),
    ))
      expect(hi[k], k).toBeTruthy();
    expect(messages("hi-IN").t("ui.vidhi.autonomy", { value: "केवल सुझाव" })).toBe(
      "स्वायत्तता: केवल सुझाव",
    );
  });

  it("keeps the base stylesheet to base tokens and the look under the workbench attribute", () => {
    const base = COMPONENT_CSS.slice(COMPONENT_CSS.indexOf("R3 (R1-D-489)"));
    for (const token of [
      "--color-hover",
      "--color-pressed",
      "--color-primary-tint",
      "--shadow-1",
      "--wb-bar",
    ])
      expect(base).not.toContain(token);
    expect(base).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
    const wb = WORKBENCH_CSS.slice(WORKBENCH_CSS.indexOf("R3 (R1-D-489)"));
    for (const line of wb.split("\n").filter((l) => l.startsWith(".ibx")))
      expect(line, line).toMatch(/^\[data-ibx-style/);
    expect(wb).toContain('[data-ibx-style="workbench"] .ibx-review');
  });
});

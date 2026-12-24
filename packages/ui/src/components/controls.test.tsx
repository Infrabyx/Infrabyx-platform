// R2b form controls (R1-D-487; FinbyxCl PR-FBX-988): button states, fields with inline-check
// messages and read-only reasons, banners, the info popover, the amount field with words, the
// validated form and the business-date picker as server markup, and the amount helpers. The
// browser checks (blur, submit, summary focus, the calendar, axe in four themes, widths) are in
// `__tests__/controls.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Banner,
  Button,
  ButtonLink,
  COMPONENT_CSS,
  Field,
  InfoPopover,
  messages,
  WORKBENCH_CSS,
} from "../index.js";
import { BusinessDatePicker } from "../date-picker/index.js";
import { AmountField, checkAmount, ValidatedForm, wordsFor } from "../form/index.js";
import { amountInWordsInr, formatAmountInput, parseAmountInr } from "../i18n/format.js";
import { BASE_MESSAGE_KEYS, baseCatalogue } from "../i18n/messages.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("Button: R2b states, markup unchanged without them (R1-D-487)", () => {
  it("renders as before without the new props (ui 1.8.0's markup)", () => {
    expect(
      html(
        <Button variant="primary" type="submit" name="go" value="1">
          Approve
        </Button>,
      ),
    ).toBe(
      '<button class="ibx-button ibx-button--primary" type="submit" value="1" name="go">Approve</button>',
    );
  });

  it("loading: a spinner, busy and inert, posting nothing", () => {
    const out = html(
      <Button variant="primary" type="submit" name="go" value="1" loading loadingLabel="Saving">
        Save
      </Button>,
    );
    expect(out).toContain('type="button"');
    expect(out).not.toContain('name="go"');
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('class="ibx-button__spinner" aria-hidden="true"');
    expect(out).toContain(">Saving</button>");
    expect(html(<Button loading>Save</Button>)).toContain(
      'Save<span class="ibx-visually-hidden"> (in progress)</span>',
    );
  });

  it("disabledReason: focusable, inert, and the reason described in text", () => {
    const out = html(
      <Button variant="primary" type="submit" disabledReason="A different user must check it.">
        Approve
      </Button>,
    );
    expect(out).not.toContain('disabled=""');
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('type="button"');
    const id = /aria-describedby="([^"]+)"/.exec(out)![1]!;
    expect(out).toContain(
      `<span class="ibx-button__reason" id="${id}">A different user must check it.</span>`,
    );
  });

  it("icon: decorative, before the label, on links too", () => {
    expect(html(<Button icon={<svg />}>Create</Button>)).toContain(
      '<span class="ibx-button__icon" aria-hidden="true"><svg></svg></span>Create',
    );
    expect(
      html(
        <ButtonLink href="/new" icon={<svg />}>
          Create
        </ButtonLink>,
      ),
    ).toContain('aria-hidden="true"><svg></svg></span>Create</a>');
  });
});

describe("Field: a prefix before the input (PR-FBX-983)", () => {
  it("shows the prefix, reads it with the label, and posts only what is typed", () => {
    const out = html(
      <Field
        id="mobile"
        label="Mobile number"
        helpKey="k"
        type="tel"
        inputMode="numeric"
        prefix="+91"
        defaultValue="9000000001"
      />,
    );
    expect(out).toContain('<span class="ibx-field__prefix" aria-hidden="true">+91</span>');
    expect(out).toContain('<span class="ibx-visually-hidden">, +91</span>');
    expect(out).toContain('inputMode="numeric"');
    expect(out).toContain('value="9000000001"');
    expect(out.match(/<label[^>]*>.*?<\/label>/)![0]).toContain(", +91");
  });

  it("leaves the markup unchanged without one", () => {
    expect(html(<Field id="a" label="A" helpKey="k" />)).not.toContain("ibx-field__prefix");
    expect(html(<Field id="a" label="A" helpKey="k" />)).not.toContain("ibx-field__affix");
  });
});

describe("BusinessDatePicker: the format stays on one line (PR-FBX-1001 (b))", () => {
  it("puts DD-MM-YYYY, IST in its own span, which the styles never wrap", () => {
    const out = html(
      <BusinessDatePicker
        id="d"
        label="Date"
        helpKey="k"
        businessDate="2026-12-22"
        hint="The day the instalment is due."
      />,
    );
    expect(out).toContain('<span class="ibx-nowrap">DD-MM-YYYY, IST</span>');
    expect(COMPONENT_CSS).toMatch(/\.ibx-nowrap \{ white-space: nowrap; \}/);
  });
});

describe("Field: inline-check messages and read-only (R1-D-487)", () => {
  it("carries the messages and an empty, hidden error line to fill", () => {
    const out = html(
      <Field
        id="pan"
        label="PAN"
        helpKey="k"
        required
        pattern="[A-Z]{5}[0-9]{4}[A-Z]"
        validation={{ valueMissing: "Enter the PAN", patternMismatch: "Enter 10 characters" }}
      />,
    );
    expect(out).toContain('data-msg-value-missing="Enter the PAN"');
    expect(out).toContain('data-msg-pattern-mismatch="Enter 10 characters"');
    expect(out).toContain('pattern="[A-Z]{5}[0-9]{4}[A-Z]"');
    expect(out).toContain('<p class="ibx-field__error" id="pan-error" hidden=""></p>');
    expect(out).not.toContain("aria-describedby");
  });

  it("shows a server error and links it", () => {
    const out = html(
      <Field id="pan" label="PAN" helpKey="k" error="Enter 10 characters" validation={{}} />,
    );
    expect(out).toContain('<p class="ibx-field__error" id="pan-error">Enter 10 characters</p>');
    expect(out).toContain('aria-describedby="pan-error"');
    expect(out).toContain('aria-invalid="true"');
  });

  it("read-only says why and drops required or optional", () => {
    const out = html(
      <Field id="by" label="Sanctioned by" helpKey="k" readOnly="Read-only: set at sanction." />,
    );
    expect(out).toContain("ibx-field--readonly");
    expect(out).toContain('readOnly=""');
    expect(out).toContain(
      '<p class="ibx-field__hint ibx-field__readonly" id="by-ro">Read-only: set at sanction.</p>',
    );
    expect(out).toContain('aria-describedby="by-ro"');
    expect(out).not.toContain("optional");
  });
});

describe("Banner (R1-D-487; standard §6)", () => {
  it("starts with its name, pairs an icon with text and is a status", () => {
    const out = html(
      <Banner tone="info" name="SANDBOX" printWatermark="SANDBOX">
        Test data only.
      </Banner>,
    );
    expect(out).toContain('role="status"');
    expect(out).toContain('<strong class="ibx-banner__name">SANDBOX</strong> Test data only.');
    expect(out).toContain('class="ibx-banner__icon" aria-hidden="true"');
    expect(out).toContain('class="ibx-banner__watermark" aria-hidden="true"');
    expect(out).not.toMatch(/close|dismiss/i);
  });

  it("break-glass is an alert with its one action", () => {
    const out = html(
      <Banner
        tone="danger"
        name="Break-glass access"
        live="assertive"
        action={<a href="/end">End session</a>}
      >
        active until 11:30 IST.
      </Banner>,
    );
    expect(out).toContain('role="alert"');
    expect(out).toContain('<div class="ibx-banner__action"><a href="/end">End session</a></div>');
  });
});

describe("InfoPopover (R1-D-487; the components sheet)", () => {
  it("is a named button opening a native popover dialog named by its title", () => {
    const out = html(
      <InfoPopover
        label="Overdue EMIs"
        reference={{
          instrument: "Master Direction",
          paragraph: "para 5",
          date: "01-04-2026",
          href: "https://example.org/md",
        }}
        howCalculatedHref="/help/overdue"
      >
        Sum of instalments past their due date.
      </InfoPopover>,
    );
    const id = /popoverTarget="([^"]+)"|popovertarget="([^"]+)"/i.exec(out)!;
    const target = id[1] ?? id[2]!;
    expect(out).toContain('aria-label="About Overdue EMIs"');
    expect(out).toContain(
      `popover="auto" id="${target}" role="dialog" aria-labelledby="${target}-title"`,
    );
    expect(out).toContain(
      `<span class="ibx-info__title" role="heading" aria-level="3" id="${target}-title">Overdue EMIs</span>`,
    );
    expect(out).toContain("Regulatory reference");
    expect(out).toContain('rel="noopener noreferrer">Master Direction</a> · para 5 · 01-04-2026');
    expect(out).toContain('<a href="/help/overdue">How this is calculated</a>');
  });

  it("shows a placeholder while the reference is being sourced", () => {
    const out = html(
      <InfoPopover label="CRAR" reference={{ placeholder: "To be supplied." }}>
        Capital to risk-weighted assets.
      </InfoPopover>,
    );
    expect(out).toContain('<span class="ibx-info__ref-text">To be supplied.</span>');
    // Phrasing content only: valid inside a paragraph.
    expect(out).not.toMatch(/<(div|p|h\d|section)\b/);
  });
});

describe("Amounts: words, parsing and the field's text (R1-D-487)", () => {
  it("writes the amount as on a cheque, in English and Hindi", () => {
    expect(amountInWordsInr(50_000_000)).toBe("Rupees five lakh only");
    expect(amountInWordsInr(100_050)).toBe("Rupees one thousand and fifty paise only");
    expect(amountInWordsInr(100)).toBe("Rupees one only");
    expect(amountInWordsInr(0)).toBe("Rupees zero only");
    expect(amountInWordsInr(1_234_567_890_00)).toBe(
      "Rupees one hundred twenty-three crore forty-five lakh sixty-seven thousand eight hundred ninety only",
    );
    expect(amountInWordsInr(50_000_000, "hi-IN")).toBe("पाँच लाख रुपये मात्र");
    expect(amountInWordsInr(100_050, "hi-IN")).toBe("एक हज़ार रुपये और पचास पैसे मात्र");
    expect(() => amountInWordsInr(-1)).toThrow();
  });

  it("parses typed amounts to paise without floats, and refuses what is not an amount", () => {
    expect(parseAmountInr("500000")).toEqual({ ok: true, minor: 50_000_000 });
    expect(parseAmountInr("5,00,000")).toEqual({ ok: true, minor: 50_000_000 });
    expect(parseAmountInr(" ₹ 5,00,000.5 ")).toEqual({ ok: true, minor: 50_000_050 });
    expect(parseAmountInr("0.07")).toEqual({ ok: true, minor: 7 });
    expect(parseAmountInr(".5")).toEqual({ ok: true, minor: 50 });
    expect(parseAmountInr("")).toEqual({ ok: false, reason: "empty" });
    for (const bad of ["-5", "5,,000", "5,000,", "5e5", "five", "5.0.0", "1 000", "+5"])
      expect(parseAmountInr(bad), bad).toEqual({ ok: false, reason: "invalid" });
    expect(parseAmountInr("5.005")).toEqual({ ok: false, reason: "precision" });
    expect(parseAmountInr("90071992547409.92")).toEqual({ ok: false, reason: "too_large" });
    expect(parseAmountInr("90071992547409.91")).toEqual({
      ok: true,
      minor: Number.MAX_SAFE_INTEGER,
    });
  });

  it("formats the field's text in Indian grouping with paise, and checks bounds", () => {
    expect(formatAmountInput(50_000_050)).toBe("5,00,000.50");
    const messages = {
      invalid: "bad",
      precision: "paise",
      tooLarge: "big",
      belowMin: "min",
      aboveMax: "max",
    };
    expect(checkAmount("", { messages })).toBe("");
    expect(checkAmount("x", { messages })).toBe("bad");
    expect(checkAmount("1.001", { messages })).toBe("paise");
    expect(checkAmount("99", { min: 10_000, messages })).toBe("min");
    expect(checkAmount("101", { max: 10_000, messages })).toBe("max");
    expect(checkAmount("100", { min: 10_000, max: 10_000, messages })).toBe("");
    expect(wordsFor("5,00,000", "en-IN")).toBe("Rupees five lakh only");
    expect(wordsFor("5,00", "en-IN")).toBe("Rupees five hundred only");
    expect(wordsFor("x", "en-IN")).toBe("");
  });
});

describe("AmountField and ValidatedForm as server markup (R1-D-487)", () => {
  it("renders the ₹ prefix, the typed text unchanged and the words, described by both", () => {
    const out = html(
      <AmountField
        id="amt"
        label="Loan amount"
        helpKey="k"
        hint="Up to ₹50 lakh"
        defaultValue="500000"
        required
      />,
    );
    expect(out).toContain('<span class="ibx-amount__prefix" aria-hidden="true">₹</span>');
    expect(out).toContain('value="500000"');
    expect(out).toContain('inputMode="decimal"');
    expect(out).toContain('aria-describedby="amt-hint amt-words"');
    expect(out).toContain('<p class="ibx-amount__words" id="amt-words">Rupees five lakh only</p>');
    expect(out).toContain('<span class="ibx-visually-hidden">, in rupees</span>');
  });

  it("keeps a refused amount as typed, with the server's error", () => {
    const out = html(
      <AmountField
        id="amt"
        label="Loan amount"
        helpKey="k"
        defaultValue="5,00,0x"
        error="Enter an amount"
      />,
    );
    expect(out).toContain('value="5,00,0x"');
    expect(out).toContain('<p class="ibx-field__error" id="amt-error">Enter an amount</p>');
    expect(out).toContain('aria-describedby="amt-error amt-words"');
    expect(out).toContain('aria-invalid="true"');
  });

  it("is a form that posts without script, with a hidden summary or the server's errors", () => {
    const empty = html(
      <ValidatedForm id="f" action="/save">
        <Field id="name" label="Name" helpKey="k" />
      </ValidatedForm>,
    );
    expect(empty).toContain('<form id="f" noValidate="" action="/save" method="post">');
    expect(empty).toMatch(
      /class="ibx-error-summary" role="alert" tabindex="-1" id="f-summary"[^>]* hidden=""/,
    );
    // A form with a file posts it without script too (PR-OH-36).
    expect(
      html(
        <ValidatedForm id="up" encType="multipart/form-data">
          <input type="file" name="file" />
        </ValidatedForm>,
      ),
    ).toMatch(/^<form id="up"[^>]* encType="multipart\/form-data"/i);
    const failed = html(
      <ValidatedForm id="f" errors={[{ fieldId: "name", message: "Enter the name" }]}>
        <Field id="name" label="Name" helpKey="k" error="Enter the name" />
      </ValidatedForm>,
    );
    expect(failed).not.toMatch(/id="f-summary"[^>]* hidden=""/);
    expect(failed).toContain('<a href="#name">Enter the name</a>');
    expect(failed).toContain("There is a problem");
  });
});

describe("BusinessDatePicker as server markup (R1-D-487; React Aria, R1-D-484)", () => {
  const out = html(
    <BusinessDatePicker
      id="vd"
      label="Value date"
      helpKey="k"
      businessDate="2026-11-30"
      defaultValue="2026-11-27"
      weeklyOff={[0]}
      required
    />,
  );

  it("renders DD-MM-YYYY segments with '-' between them and posts the ISO date", () => {
    const segs = [...out.matchAll(/data-type="(day|month|year|literal)">([^<]*)</g)].map(
      (m) => `${m[1]}:${m[2]}`,
    );
    expect(segs).toEqual(["day:27", "literal:-", "month:11", "literal:-", "year:2026"]);
    expect(out).toContain(
      '<input type="hidden" class="" data-rac="" name="vd" value="2026-11-27"/>',
    );
  });

  it("labels the group and its calendar button, and states the format and zone", () => {
    expect(out).toContain('role="group"');
    expect(out).toContain('aria-label="Choose date: Value date"');
    expect(out).toContain("DD-MM-YYYY, IST");
    expect(out).toContain("(required)");
    expect(out).toContain('class="ibx-datepicker-wrap"');
  });

  it("is never in the root export (its own subpath, R1-D-483 (3))", async () => {
    const root = await import("../index.js");
    expect(Object.keys(root)).not.toContain("BusinessDatePicker");
    expect(Object.keys(root)).not.toContain("AmountField");
  });
});

describe("Catalogue and styles (R1-D-487)", () => {
  it("has every new key in English and Hindi", () => {
    const hi = baseCatalogue("hi-IN")!;
    for (const k of BASE_MESSAGE_KEYS.filter((k) => /^ui\.(amount|date|info|button)\./.test(k)))
      expect(hi[k], k).toBeTruthy();
    expect(messages("hi-IN").t("ui.info.button", { label: "CRAR" })).toBe("CRAR के बारे में");
  });

  it("keeps the base stylesheet to base tokens and the look under the workbench attribute", () => {
    for (const token of ["--color-hover", "--color-pressed", "--color-primary-tint"])
      expect(COMPONENT_CSS.slice(COMPONENT_CSS.indexOf("R2b form controls"))).not.toContain(token);
    const wb = WORKBENCH_CSS.slice(WORKBENCH_CSS.indexOf("R2b form controls"));
    for (const line of wb
      .split("\n")
      .filter((l) => l.startsWith(".ibx") || l.startsWith("[data-ibx-style")))
      expect(line.startsWith('[data-ibx-style="workbench"]'), line).toBe(true);
    expect(COMPONENT_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});

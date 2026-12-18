"use client";
// The amount input of `AmountField` (FinbyxCl PR-FBX-988 R2b; R1-D-487; the product's modern UI/UX
// standard §5, the components sheet). Typed freely; never reformatted while the person types. Each
// keystroke updates the amount in words under the field ("Rupees five lakh only") and the field's
// custom validity; leaving the field formats a valid amount in Indian grouping with paise
// ("5,00,000.00"). The value posted is what the field shows: the server parses it again with
// `parseAmountInr`, which is the check that counts.
import { useState, type ChangeEvent, type FocusEvent } from "react";
import { formatAmountInput, parseAmountInr, type SupportedLocale } from "../i18n/format.js";
import { checkAmount, wordsFor, type AmountInputMessages } from "./amount-core.js";

export type { AmountInputMessages };

export interface AmountInputProps {
  id: string;
  name: string;
  defaultValue?: string;
  required?: boolean;
  /** Bounds in paise, inclusive. */
  min?: number;
  max?: number;
  locale: SupportedLocale;
  describedBy?: string;
  invalidOnLoad?: boolean;
  messages: AmountInputMessages;
  /** `data-msg-*` attributes for `ValidatedForm` (`valueMissing`). */
  dataMessages?: Readonly<Record<string, string>>;
  helpKey: string;
}

export function AmountInput(p: AmountInputProps) {
  const [words, setWords] = useState(() => wordsFor(p.defaultValue ?? "", p.locale));
  const check = (el: HTMLInputElement) => {
    el.setCustomValidity(
      checkAmount(el.value, {
        ...(p.min !== undefined ? { min: p.min } : {}),
        ...(p.max !== undefined ? { max: p.max } : {}),
        messages: p.messages,
      }),
    );
  };
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    check(e.currentTarget);
    setWords(wordsFor(e.currentTarget.value, p.locale));
  };
  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const r = parseAmountInr(el.value);
    if (r.ok) el.value = formatAmountInput(r.minor);
    check(el);
  };
  return (
    <>
      <span className="ibx-amount__control">
        <span className="ibx-amount__prefix" aria-hidden="true">
          ₹
        </span>
        <input
          className="ibx-field__input ibx-amount__input"
          id={p.id}
          name={p.name}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          defaultValue={p.defaultValue}
          required={p.required}
          aria-describedby={p.describedBy}
          aria-invalid={p.invalidOnLoad ? true : undefined}
          data-help-key={p.helpKey}
          {...p.dataMessages}
          onChange={onChange}
          onBlur={onBlur}
          ref={(el) => {
            if (el) check(el);
          }}
        />
      </span>
      <p className="ibx-amount__words" id={`${p.id}-words`}>
        {words}
      </p>
    </>
  );
}

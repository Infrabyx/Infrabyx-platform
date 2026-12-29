// `FileFingerprint` (Finbyx PR-FBX-944; R1-D-752): the server's half. A group of two: the chooser,
// and the text field that is posted. A person may type or paste a fingerprint instead, and without
// script that is the way it works.
import { FieldError, fieldMessageAttributes } from "../components/forms.js";
import { HelpButton, type HelpEntry } from "../components/help.js";
import { formWords } from "../i18n/form-words.js";
import { messages, type Messages } from "../i18n/messages.js";
import { FingerprintChooser } from "./file-fingerprint-client.js";

const en = messages("en-IN");
const MB = 1024 * 1024;

export interface FileFingerprintProps {
  /** The id and, without `name`, the name of the posted text field. */
  id: string;
  name?: string;
  /** What the file is ("Inspection report"). */
  label: string;
  helpKey: string;
  help?: HelpEntry;
  hint?: string;
  /** For the chooser only (".pdf,application/pdf"): the server never sees the file. */
  accept?: string;
  /** The largest file read, in whole MB. Default 50; the browser holds the file in memory. */
  maxMb?: number;
  required?: boolean;
  defaultValue?: string;
  /** The server's error after a refused post. */
  error?: string;
  t?: Messages;
}

/** A file field that posts the file's SHA-256 and never the file. */
export function FileFingerprint(p: FileFingerprintProps) {
  const t = p.t ?? en;
  const w = formWords(t);
  const maxMb = p.maxMb ?? 50;
  const id = p.id;
  const limit = { limit: maxMb };
  return (
    <fieldset
      className={`ibx-field ibx-fingerprint${p.error ? " ibx-field--error" : ""}`}
      aria-describedby={[p.hint ? `${id}-hint` : "", `${id}-how`].filter(Boolean).join(" ")}
    >
      <legend className="ibx-field__label">
        {p.label}
        <span className="ibx-field__req">
          {" "}
          ({p.required ? t.t("ui.field.required") : t.t("ui.field.optional")})
        </span>
      </legend>
      {p.help ? <HelpButton entry={p.help} label={p.label} t={t} /> : null}
      {p.hint ? (
        <p className="ibx-field__hint" id={`${id}-hint`}>
          {p.hint}
        </p>
      ) : null}
      <p className="ibx-field__hint" id={`${id}-how`}>
        {w("ui.fingerprint.how")}
      </p>
      <FingerprintChooser
        id={id}
        {...(p.accept !== undefined ? { accept: p.accept } : {})}
        maxBytes={maxMb * MB}
        describedBy={`${id}-how`}
        words={{
          choose: t.t("ui.upload.choose"),
          working: w("ui.fingerprint.working"),
          done: w("ui.fingerprint.done"),
          empty: w("ui.fingerprint.empty"),
          too_large: w("ui.fingerprint.too_large", limit),
          unreadable: w("ui.fingerprint.unreadable"),
          unavailable: w("ui.fingerprint.unavailable"),
        }}
      />
      <label className="ibx-field__label" htmlFor={id}>
        {w("ui.fingerprint.value")}
      </label>
      <p className="ibx-field__hint" id={`${id}-value-hint`}>
        {w("ui.fingerprint.value_hint")}
      </p>
      <FieldError id={`${id}-error`} error={p.error} live />
      <input
        className="ibx-field__input ibx-fingerprint__value"
        type="text"
        id={id}
        name={p.name ?? id}
        required={p.required}
        defaultValue={p.defaultValue}
        pattern="[0-9a-fA-F]{64}"
        maxLength={64}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={[`${id}-value-hint`, p.error ? `${id}-error` : ""]
          .filter(Boolean)
          .join(" ")}
        data-help-key={p.helpKey}
        {...fieldMessageAttributes({
          valueMissing: w("ui.fingerprint.missing"),
          patternMismatch: w("ui.fingerprint.wrong"),
        })}
      />
    </fieldset>
  );
}

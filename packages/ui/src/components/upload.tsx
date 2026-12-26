// The file drop zone (FinbyxCl PR-FBX-988 R3; R1-D-489; the components sheet "Form fields, …, file
// upload"). A server component; its one script shows the chosen file's name.
//
// The zone is the field's label, so the whole zone is one target (click, Enter or Space on the
// native file input). The input is laid over the zone, transparent, so a file dropped anywhere on
// it reaches the input natively; focus on the input draws the ring around the whole zone. The name
// of a chosen file is shown and announced before it is sent (PR-EQ-051; `ChosenFiles`). Uploaded
// files are listed with their malware-scan state as a status chip; the list is a polite live
// region, so a scan result the product re-renders is announced. The type and size are checked on
// the server; `accept` only filters the chooser.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { StatusChip, type StatusTone } from "./blocks.js";
import { ChosenFiles } from "./upload-client.js";

const en = messages("en-IN");

export type UploadState = "scanning" | "clean" | "blocked" | "failed";

const STATE_TONE: Record<UploadState, StatusTone> = {
  scanning: "info",
  clean: "success",
  blocked: "danger",
  failed: "danger",
};

export interface UploadedFile {
  name: string;
  /** As shown ("1.2 MB"). */
  size: string;
  state: UploadState;
  /** Why it was blocked or failed, in a sentence. */
  reason?: string;
}

export interface FileDropProps {
  /** The field's label ("Income proof"). */
  label: string;
  name: string;
  /** Accepted types and the limit, in words ("PDF, up to 10 MB"). */
  hint: string;
  /** For the chooser only (".pdf,application/pdf"); the server checks the type. */
  accept?: string;
  multiple?: boolean;
  required?: boolean;
  /** Files already uploaded, with their scan state. */
  files?: readonly UploadedFile[];
  /** The field's error, from the server. */
  error?: ReactNode;
  id?: string;
  t?: Messages;
}

/** A file field whose whole drop zone is the target, with uploaded files and their scan state. */
export function FileDrop(p: FileDropProps) {
  const t = p.t ?? en;
  const auto = useId();
  const id = p.id ?? `ibx-file-${auto.replace(/[^\w-]/g, "")}`;
  const describedBy = [`${id}-hint`, p.error ? `${id}-error` : ""].filter(Boolean).join(" ");
  return (
    <div className={`ibx-field ibx-filedrop${p.error ? " ibx-field--invalid" : ""}`}>
      <span className="ibx-field__label" id={`${id}-label`}>
        {p.label}
        {p.required ? <span className="ibx-field__req"> ({t.t("ui.field.required")})</span> : null}
      </span>
      <div className="ibx-filedrop__zone">
        <label className="ibx-filedrop__text" htmlFor={id}>
          <span className="ibx-filedrop__icon" aria-hidden="true">
            {"\u2191"}
          </span>
          <span className="ibx-filedrop__choose">
            {t.t(p.multiple ? "ui.upload.choose_many" : "ui.upload.choose")}
          </span>
          <span className="ibx-filedrop__hint" id={`${id}-hint`}>
            {p.hint}
          </span>
        </label>
        <input
          className="ibx-filedrop__input"
          type="file"
          id={id}
          name={p.name}
          accept={p.accept}
          multiple={p.multiple}
          required={p.required}
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          aria-invalid={p.error ? true : undefined}
        />
      </div>
      <ChosenFiles inputId={id} one={t.t("ui.upload.chosen")} many={t.t("ui.upload.chosen_many")} />
      {p.error ? (
        <p className="ibx-field__error" id={`${id}-error`}>
          <span aria-hidden="true">! </span>
          {p.error}
        </p>
      ) : null}
      <ul
        className="ibx-filedrop__files"
        aria-live="polite"
        aria-label={`${p.label}: ${t.t("ui.upload.files")}`}
      >
        {(p.files ?? []).map((f) => (
          <li key={f.name} className="ibx-filedrop__file">
            <span className="ibx-filedrop__name">{f.name}</span>
            <span className="ibx-filedrop__size">{f.size}</span>
            <StatusChip tone={STATE_TONE[f.state]}>{t.t(`ui.upload.${f.state}`)}</StatusChip>
            {f.reason ? <span className="ibx-filedrop__reason">{f.reason}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

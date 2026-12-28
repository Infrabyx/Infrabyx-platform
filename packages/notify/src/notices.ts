// The words a product adds to every notice (LawDocsComply PR-LDC-91; R1-D-690). The platform's own
// classes carry one to three technical values, so a mail of them could name neither the organisation
// nor what is to be approved. A product answers the words for any class, once, when the notice is
// written; they are stored with its values and never replace one.

import { type NotificationClass, NotificationRequest, type Tx } from "@infrabyx/contracts";
import { BRAND_LOGO_VARIABLE, RECIPIENT_NAME_VARIABLE, emailVariables } from "./template-lint.js";

type Values = NotificationRequest["vars"];

/** What the product says about one notice. */
export interface NoticeWords {
  /** Text for the names in `variables`. INTERNAL only, as every value of a notice. */
  vars?: Readonly<Record<string, string>>;
  /** The page of this product to open, in place of the sender's (`/approvals/apr_…`). */
  deepLink?: string;
}

export interface NoticeDescriber {
  /**
   * The names that `describe` answers, for example `title`, `detail`, `page_url`, `tenant_name`. A
   * tenant's own email of any class may use them: give `TenantTemplateStore` the same list as
   * `lint.noticeVariables`.
   */
  variables: readonly string[];
  /**
   * Called once for each new notice, inside its transaction, with the class, the sender's values and
   * its link. Answer every name for every class: a mail whose template uses a missing one is not
   * sent. An error fails the transaction, so answer `undefined` for what you do not know.
   */
  describe(
    tx: Tx,
    cls: NotificationClass,
    vars: Readonly<Values>,
    deepLink: string,
  ): Promise<NoticeWords | undefined>;
}

const NAME = /^[a-z][a-zA-Z0-9_]*$/;
/** `code` holds a one-time code and is looked at before a delivery. */
const RESERVED = new Set([BRAND_LOGO_VARIABLE, RECIPIENT_NAME_VARIABLE, "code"]);

/** What is wrong with the list of names; empty means nothing. */
export function noticeVariableFindings(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const n of names)
    if (!NAME.test(n)) out.push(`${JSON.stringify(n)} is not a variable's name`);
    else if (RESERVED.has(n)) out.push(`${n} is a reserved name`);
  if (new Set(names).size !== names.length) out.push("a name is listed twice");
  return out;
}

/**
 * A notice's values and link with the product's words. The sender's own value stands. A name that is
 * not in the list, a value that is no short text and a link that is no path of the product are
 * errors of the program, never cut or guessed.
 */
export async function describeNotice(
  by: NoticeDescriber | undefined,
  tx: Tx,
  cls: NotificationClass,
  vars: Values,
  deepLink: string,
): Promise<{ vars: Values; deepLink: string }> {
  const words = await by?.describe(tx, cls, Object.freeze({ ...vars }), deepLink);
  if (!by || !words) return { vars, deepLink };
  const said = NotificationRequest.shape.vars.parse(words.vars ?? {});
  for (const n of Object.keys(said))
    if (!by.variables.includes(n))
      throw new RangeError(`notices.describe answered ${n} for ${cls.id}, which it does not list`);
  return {
    vars: { ...said, ...vars },
    deepLink: words.deepLink ? NotificationRequest.shape.deepLink.parse(words.deepLink) : deepLink,
  };
}

/** The values without the product's words, for a channel that takes the class's own only. */
export function classValues<V>(
  by: NoticeDescriber | undefined,
  cls: NotificationClass,
  vars: Readonly<Record<string, V>>,
): Record<string, V> {
  const own = new Set(emailVariables(cls));
  return Object.fromEntries(
    Object.entries(vars).filter(([n]) => own.has(n) || !by?.variables.includes(n)),
  );
}

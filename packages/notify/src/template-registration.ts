// The texts an organisation registers for SMS (DLT) and WhatsApp, and how far each one is (Equator
// PR-EQ-1011; R1-D-793): draft, submitted, registered, or refused; and withdrawn. The platform sends
// nothing to an operator or to Meta: a person submits the text there and records here what came back.
// A text never changes: another wording is another draft. `registry` gives `TenantTemplateStore` and
// every delivery the registered ones only, so a withdrawn text stops at once.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { canonicalDigest, newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError } from "@infrabyx/tenancy";
import {
  assertReviewed,
  recordReview,
  reviewsOf,
  type ReviewSubject,
  type TemplateReview,
  type TemplateReviewInput,
  type TemplateReviewPolicy,
} from "./template-review.js";
import { TEMPLATE_MAKER_ROLES, type TemplateRegistry } from "./template-store.js";

export type RegistrationState = "draft" | "submitted" | "registered" | "refused" | "withdrawn";

export interface RegistrationDraft {
  channel: "sms" | "whatsapp";
  /** The language of the text, such as `en` or `hi-IN`. */
  locale: string;
  /** A name for people. */
  label: string;
  /** The words, each variable as `{{name}}`; their order in the text is the order they are sent in. */
  text: string;
  /** The notification classes it is for; omitted: any. */
  classes?: readonly string[];
  /** For WhatsApp: the category it is submitted under. */
  category?: "utility" | "authentication" | "marketing";
}

/** What the operator or Meta gave the text. */
export type RegistrationIds =
  | { channel: "sms"; dltTemplateId: string; senderId: string; dltEntityId: string }
  | { channel: "whatsapp"; name: string; lang: string };

export interface TemplateRegistration extends RegistrationDraft {
  registrationId: string;
  state: RegistrationState;
  vars: readonly string[];
  ids: RegistrationIds | null;
  /** Why it was refused or withdrawn. */
  reason: string | null;
  createdBy: string;
  createdAt: Date;
  stateBy: string;
  stateAt: Date;
}

interface Row {
  id: string;
  channel: "sms" | "whatsapp";
  locale: string;
  label: string;
  body: string;
  vars: string[];
  classes: string[] | null;
  category: RegistrationDraft["category"] | null;
  state: RegistrationState;
  dlt_template_id: string | null;
  sender_id: string | null;
  dlt_entity_id: string | null;
  wa_name: string | null;
  wa_lang: string | null;
  content_digest: string;
  reason: string | null;
  created_by: string;
  created_at: Date;
  state_by: string;
  state_at: Date;
}

const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const CLASS = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const VAR = /\{\{([a-z][a-zA-Z0-9_]*)\}\}/g;

const toRegistration = (r: Row): TemplateRegistration => ({
  registrationId: r.id,
  channel: r.channel,
  locale: r.locale,
  label: r.label,
  text: r.body,
  vars: r.vars,
  ...(r.classes ? { classes: r.classes } : {}),
  ...(r.category ? { category: r.category } : {}),
  state: r.state,
  ids: r.dlt_template_id
    ? {
        channel: "sms",
        dltTemplateId: r.dlt_template_id,
        senderId: r.sender_id as string,
        dltEntityId: r.dlt_entity_id as string,
      }
    : r.wa_name
      ? { channel: "whatsapp", name: r.wa_name, lang: r.wa_lang as string }
      : null,
  reason: r.reason,
  createdBy: r.created_by,
  createdAt: r.created_at,
  stateBy: r.state_by,
  stateAt: r.state_at,
});

const subject = (r: Row): ReviewSubject => ({
  id: r.id,
  channel: r.channel,
  locale: r.locale,
  digest: r.content_digest,
  maker: r.created_by,
});

export class TemplateRegistrations {
  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      /** Legal review before a text is submitted; off unless given. */
      review?: TemplateReviewPolicy;
    },
  ) {}

  /** The registered texts, for `TenantTemplateStore`; asked again at every delivery. */
  readonly registry: TemplateRegistry = {
    sms: async (ctx, id) => {
      const r = await this.registered(ctx, "channel = 'sms' and dlt_template_id = $2", [id]);
      return (
        r && {
          dltTemplateId: r.dlt_template_id as string,
          senderId: r.sender_id as string,
          dltEntityId: r.dlt_entity_id as string,
          vars: r.vars,
          ...(r.classes ? { classes: r.classes } : {}),
        }
      );
    },
    whatsapp: async (ctx, name, lang) => {
      const r = await this.registered(
        ctx,
        "channel = 'whatsapp' and wa_name = $2 and wa_lang = $3",
        [name, lang],
      );
      return (
        r && {
          name: r.wa_name as string,
          lang: r.wa_lang as string,
          category: r.category as NonNullable<Row["category"]>,
          vars: r.vars,
          ...(r.classes ? { classes: r.classes } : {}),
        }
      );
    },
  };

  private registered(ctx: KernelContext, where: string, values: string[]) {
    return this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Row>(
            `select * from notify.template_registration
              where tenant_id = $1 and state = 'registered' and ${where}`,
            [ctx.tenantId, ...values],
          )
        ).rows[0],
    );
  }

  /** Write a text down. Nothing is submitted. */
  async draft(ctx: KernelContext, d: RegistrationDraft): Promise<{ registrationId: string }> {
    assertMaker(ctx);
    const bad = (why: string): never => {
      throw new RangeError(why);
    };
    const label = d.label.trim();
    if (d.channel !== "sms" && d.channel !== "whatsapp")
      bad("only SMS and WhatsApp are registered");
    if (!LOCALE.test(d.locale)) bad("a language tag such as en or hi-IN");
    if (!label || label.length > 120) bad("a label of 1 to 120 characters");
    if (!d.text.trim() || d.text.length > 2000 || d.text.includes("\u0000"))
      bad("a text of 1 to 2000 characters");
    if ((d.channel === "whatsapp") !== (d.category !== undefined))
      bad("a WhatsApp text has a category, and an SMS has none");
    if (d.category && !["utility", "authentication", "marketing"].includes(d.category))
      bad("the category is utility, authentication or marketing");
    const classes = d.classes ? [...new Set(d.classes)] : null;
    if (classes && (!classes.length || classes.length > 200 || classes.some((c) => !CLASS.test(c))))
      bad("the classes are 1 to 200 class ids, or left out");
    const vars = [...d.text.matchAll(VAR)].map((m) => m[1] as string);
    if (new Set(vars).size !== vars.length || vars.length > 10)
      bad("at most 10 variables, each once: the values are sent in their order");
    if (/\{\{|\}\}/.test(d.text.replace(VAR, ""))) bad("a variable is written as {{name}}");
    const id = newId("ntr");
    const digest = canonicalDigest({
      channel: d.channel,
      locale: d.locale,
      text: d.text,
      category: d.category ?? null,
      classes,
    });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `insert into notify.template_registration
             (id, tenant_id, channel, locale, label, body, vars, classes, category, content_digest, created_by, state_by)
           values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $11)`,
          [
            id,
            ctx.tenantId,
            d.channel,
            d.locale,
            label,
            d.text,
            JSON.stringify(vars),
            classes ? JSON.stringify(classes) : null,
            d.category ?? null,
            digest,
            ctx.principal.id,
          ],
        );
        await this.o.audit.record(tx, {
          action: "notify.registration.draft",
          resourceType: "template_registration",
          resourceId: id,
          after: { channel: d.channel, locale: d.locale, content_digest: digest },
        });
        return { registrationId: id };
      },
      { action: "notify.registration.draft" },
    );
  }

  /** Record the legal review of a text that is not submitted yet. The last one counts. */
  async review(ctx: KernelContext, registrationId: string, r: TemplateReviewInput): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.lock(tx, registrationId, ["draft"]);
        await recordReview(tx, this.o.audit, this.o.review, subject(row), r);
      },
      { action: "notify.template.review" },
    );
  }

  reviews(ctx: KernelContext, registrationId: string): Promise<TemplateReview[]> {
    return this.o.kernel.read(ctx, (tx) => reviewsOf(tx, registrationId));
  }

  /** Say that the text was handed in to the operator or to Meta. */
  submitted(ctx: KernelContext, registrationId: string): Promise<void> {
    return this.move(ctx, registrationId, ["draft"], "submitted", async (tx, r) => {
      await assertReviewed(tx, this.o.review, subject(r));
      return {};
    });
  }

  /** Say that it was registered, with the ids it was given. */
  registeredAs(ctx: KernelContext, registrationId: string, ids: RegistrationIds): Promise<void> {
    const ok =
      ids.channel === "sms"
        ? /^[0-9]{10,30}$/.test(ids.dltTemplateId) &&
          /^[A-Z]{6}$/.test(ids.senderId) &&
          /^[0-9]{19}$/.test(ids.dltEntityId)
        : /^[a-z0-9_]{1,512}$/.test(ids.name) && /^[a-z]{2,3}(_[A-Z]{2})?$/.test(ids.lang);
    if (!ok) throw new RangeError("the ids do not have the form the operator or Meta gives");
    return this.move(ctx, registrationId, ["submitted"], "registered", async (tx, r) => {
      if (r.channel !== ids.channel) throw new RangeError(`these are not the ids of ${r.channel}`);
      const set =
        ids.channel === "sms"
          ? {
              dlt_template_id: ids.dltTemplateId,
              sender_id: ids.senderId,
              dlt_entity_id: ids.dltEntityId,
            }
          : { wa_name: ids.name, wa_lang: ids.lang };
      const [a, b] = ids.channel === "sms" ? [ids.dltTemplateId, null] : [ids.name, ids.lang];
      const taken = await tx.query(
        `select 1 from notify.template_registration where tenant_id = $1 and state = 'registered'
            and (dlt_template_id = $2 or (wa_name = $2 and wa_lang = $3))`,
        [tx.ctx.tenantId, a, b],
      );
      if (taken.rowCount) throw new ConflictError("another text is registered under these ids");
      return set;
    });
  }

  /** Say that it was refused, and why. */
  refused(ctx: KernelContext, registrationId: string, reason: string): Promise<void> {
    const why = reasonOf(reason);
    return this.move(ctx, registrationId, ["submitted"], "refused", async () => ({ reason: why }));
  }

  /** Take a text out of use. A delivery that would use it fails from now on; nothing else is sent. */
  withdraw(ctx: KernelContext, registrationId: string, reason: string): Promise<void> {
    const why = reasonOf(reason);
    return this.move(
      ctx,
      registrationId,
      ["draft", "submitted", "registered"],
      "withdrawn",
      async () => ({ reason: why }),
    );
  }

  async get(ctx: KernelContext, registrationId: string): Promise<TemplateRegistration> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<Row>("select * from notify.template_registration where id = $1 and tenant_id = $2", [
        registrationId,
        ctx.tenantId,
      ]),
    );
    if (!r.rows[0]) throw new NotFoundError("registered message text");
    return toRegistration(r.rows[0]);
  }

  /** Newest first, at most 500. */
  async list(
    ctx: KernelContext,
    f: { channel?: "sms" | "whatsapp"; locale?: string; state?: RegistrationState } = {},
  ): Promise<TemplateRegistration[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<Row>(
        `select * from notify.template_registration where tenant_id = $1
            and ($2::text is null or channel = $2) and ($3::text is null or locale = $3)
            and ($4::text is null or state = $4)
          order by created_at desc, id desc limit 500`,
        [ctx.tenantId, f.channel ?? null, f.locale ?? null, f.state ?? null],
      ),
    );
    return r.rows.map(toRegistration);
  }

  private async lock(tx: Tx, id: string, from: readonly RegistrationState[]): Promise<Row> {
    const r = (
      await tx.query<Row>(
        "select * from notify.template_registration where id = $1 and tenant_id = $2 for update",
        [id, tx.ctx.tenantId],
      )
    ).rows[0];
    if (!r) throw new NotFoundError("registered message text");
    if (!from.includes(r.state)) throw new ConflictError(`this text is ${r.state}`);
    return r;
  }

  private async move(
    ctx: KernelContext,
    id: string,
    from: readonly RegistrationState[],
    to: RegistrationState,
    set: (tx: Tx, r: Row) => Promise<Partial<Row>>,
  ): Promise<void> {
    assertMaker(ctx);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await this.lock(tx, id, from);
        const more = await set(tx, r);
        await tx.query(
          `update notify.template_registration
              set state = $2, state_by = $3, state_at = now(), reason = $4,
                  dlt_template_id = coalesce($5, dlt_template_id), sender_id = coalesce($6, sender_id),
                  dlt_entity_id = coalesce($7, dlt_entity_id), wa_name = coalesce($8, wa_name),
                  wa_lang = coalesce($9, wa_lang)
            where id = $1`,
          [
            id,
            to,
            ctx.principal.id,
            more.reason ?? null,
            more.dlt_template_id ?? null,
            more.sender_id ?? null,
            more.dlt_entity_id ?? null,
            more.wa_name ?? null,
            more.wa_lang ?? null,
          ],
        );
        await this.o.audit.record(tx, {
          action: `notify.registration.${to}`,
          resourceType: "template_registration",
          resourceId: id,
          before: { state: r.state },
          after: { state: to, content_digest: r.content_digest },
        });
      },
      { action: `notify.registration.${to}` },
    );
  }
}

function assertMaker(ctx: KernelContext): void {
  if (
    ctx.scope === "platform" ||
    !ctx.principal.roles.some((r) => TEMPLATE_MAKER_ROLES.includes(r))
  )
    throw new IpbError("IPB-UX-011", {
      detail: "an organisation's own owner, administrator or maker keeps its registered texts",
    });
}

const reasonOf = (reason: string): string => {
  const r = reason.trim();
  if (!r || r.length > 500) throw new RangeError("a reason of 1 to 500 characters");
  return r;
};

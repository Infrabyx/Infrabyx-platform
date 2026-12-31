// NOTIFY service (IPB-01 NOTIFY, IPB-07-25; PL3 plan §6, PL3-D-20). One request fans out to in-app,
// email, SMS, WhatsApp and push:
// - channels: catalogue defaults → `ntf.org.routing` → the user's `ntf.user.channels`;
// - `kill.msg.<channel>` refuses a channel before any I/O (`killed`, IPB-NTF-004 semantics);
// - non-urgent classes are digest-first; urgent ones respect quiet hours unless they may bypass;
// - marketing needs a GRANTED consent for the address and purpose (default deny);
// - the platform suppression list (C-23 keyed hashes) is checked just before each send;
// - an unknown vendor outcome is resent once for `safe` classes and held for a person for `hold`
//   classes (owner, PL2-D-65), never resent automatically;
// - in a sandbox tenant (`tx.ctx.sandbox`, set by the kernel; PR-LDC-29, R1-D-87) every delivery
//   that would leave the platform is recorded as `sandboxed` and never handed to an adapter, for
//   immediate sends, one-time codes, digests and `dispatchDue` alike; in-app messages, which stay
//   in the platform, are still written. When the kernel could not read the flag, nothing is sent.
// Callers pass principal references only; addresses come from the product's `ContactResolver`
// and are never stored, logged or put on a queue.
//
// Staff by role (Udofin PR-UDF-052; R1-D-222; plan `docs/phases/R1-udofin-staff-notify-plan.md`):
// `notifyStaff` and `enqueueStaff` find the active holders of the roles in the context's tenant at
// send time, inside the recording transaction, and send a staff class (`audience: staff`, in-app
// and email) whose variables carry no personal data; nobody holding the roles is a recorded
// `no_recipients` outcome; `deliveryReceipt` gives each recipient's deliveries. `send` and
// `enqueue` refuse a staff class.
//
// Inbound replies (PR-LDC-50; R1-D-177; plan `docs/phases/R1-inbound-mail-plan.md` §4): an email
// delivery of a notification that asks for replies carries `reply+<token>@<tenant reply domain>`;
// `receiveReplies` takes the messages an EMAIL adapter's `verifyInbound` verified and accepts a
// reply only with a live token, its recipient as the sole `From`, the adapter's DMARC verdict
// (`senderAuthenticated`), a bounded parse and scanned attachments; everything else is dropped and
// counted, its body never stored.
import {
  isBool,
  isNumber,
  isRecord,
  isText,
  readSetting,
  readSettingOr,
  type ExplainedSetting,
} from "@infrabyx/contracts/setting-read";
import { AsyncLocalStorage } from "node:async_hooks";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import {
  isSandboxed,
  type ApprovalGateway,
  type AuditSink,
  type HumanQueue,
  type InboxItemInput,
  type KernelContext,
  type MutationKernel,
  type OutboxWriter,
  type Tx,
} from "@infrabyx/contracts/kernel";
import { atLeast } from "@infrabyx/contracts/data-class";
import {
  EMAIL_ATTACHMENT_LIMITS,
  INBOUND_MAIL_LIMITS,
  NotificationRequest,
  StaffNotificationRequest,
  emailAttachmentTypeOf,
  type AdapterDescriptor,
  type ChannelMatrix,
  type DeliveryReceipt,
  type DeliveryRecord,
  type DeliveryState,
  type DomainCheck,
  type EmailAttachment,
  type EmailEvent,
  type EmailMessage,
  type EmailPort,
  type FileScanPort,
  type InboundDropReason,
  type InboundEmail,
  type InboundReply,
  type NotificationAttachment,
  type NotificationClass,
  NOTIFY_CHANNELS,
  type NotifyContacts,
  type NotifyChannel,
  type NotifyPort,
  type PortCall,
  type PortHealth,
  type PushPort,
  type ReceiveRepliesResult,
  type RenderedChannels,
  type ReplyAttachment,
  type ResolvedTemplate,
  type SecretMessageResult,
  type SendResult,
  type SmsDeliveryReport,
  type SmsMessage,
  type SmsPort,
  type StaffSendResult,
  type StoragePort,
  type SuppressionInput,
  type TemplateResolver,
  type WhatsappEvent,
  type WhatsappPort,
  type WhatsappTemplateMessage,
  SMS_MAX_VARS,
  SMS_VAR_MAX_LENGTH,
} from "@infrabyx/contracts/ports";
import { internalEvent } from "@infrabyx/config/events";
import {
  addressHash,
  newId,
  randomBytes,
  sha256Hex,
  toBase64Url,
  type AddressKind,
  type SecretKey,
} from "@infrabyx/crypto";
import {
  NotFoundError,
  ServiceReader,
  type FieldCrypto,
  type ServiceReadRecord,
} from "@infrabyx/tenancy";
import { keepAttachment } from "./attachment.js";
import type { Catalogue } from "./catalogue.js";
import {
  type NoticeDescriber,
  classValues,
  describeNotice,
  noticeVariableFindings,
} from "./notices.js";
import {
  assertPreferences,
  effectiveChannels,
  namedChannel,
  isCollectionClass,
  strictChannels,
  timing,
} from "./routing.js";
import {
  BRAND_LOGO_VARIABLE,
  RECIPIENT_NAME_VARIABLE,
  greetingName,
  templateVariables,
  renderEmailTemplate,
  smsLocaleEntry,
  type EmailLogo,
} from "./template-lint.js";
import { TemplateUnavailable } from "./template-unavailable.js";
import {
  MAX_STAFF_RECIPIENTS,
  assertStaffVars,
  isStaffClass,
  lintStaffTitles,
  staffHolders,
} from "./staff.js";
import {
  REPLY_DOMAIN,
  mintReplyToken,
  parseInbound,
  replyAddress,
  replyRecipient,
  replyText,
  senderAuthenticated,
  singleFrom,
} from "./reply.js";

/** The context a push token store runs in while NOTIFY delivers (see `PgPushTokenStore`). */
export const notifyContext = new AsyncLocalStorage<KernelContext>();

export const NOTIFY_PRINCIPAL_ID = "svc_notify";
const serviceContext = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: NOTIFY_PRINCIPAL_ID, type: "service", roles: ["SVC_NOTIFY"] },
});
/** The dispatcher's identity: the cross-tenant service reader SVC_NOTIFY_DISPATCH (PL3-D-21). */
export const NOTIFY_DISPATCH_PRINCIPAL_ID = "svc_notify_dispatch";

const KIND: Record<"email" | "sms" | "whatsapp", AddressKind> = {
  email: "email",
  sms: "phone",
  whatsapp: "phone",
};
/** How long a worker has a delivery to itself; longer than any vendor call with its retry. */
const CLAIM_MINUTES = 10;
/** What a one-time code's row holds in place of the code (IPB-02-23). */
const REDACTED = "[redacted]";
/** The value of a secret variable: printable, on one line. */
const SECRET_VALUE = /^[\x21-\x7e]{8,2000}$/;
/** The longest a secret may wait in a letter (`enqueueSecretTo`). */
export const WAITING_SECRET_MAX_DAYS = 30;
const waitingSecret = (deliveryId: string) => ({
  table: "notify.waiting_secret",
  column: "secret_enc",
  rowId: deliveryId,
});
/** Part of the statement that settles a delivery: nothing waits for it any more. */
const FORGET_SECRET = "delete from notify.waiting_secret where delivery_id = $1";
/** A queued delivery that is due and that no worker has. */
const DUE =
  "id = $1 and state = 'queued' and send_after <= now() and (claimed_until is null or claimed_until <= now())";
const PLATFORM_REASONS = new Set(["hard_bounce", "complaint", "invalid"]);
/**
 * Whether a delivery on this channel is held back in this transaction's tenant (R1-D-87): every
 * channel but in-app leaves the platform. `ctx` is a kernel transaction's `tx.ctx`; an unread flag
 * counts as a sandbox (fail closed).
 */
const sandboxes = (ctx: KernelContext, channel: NotifyChannel): boolean =>
  channel !== "inapp" && isSandboxed(ctx);
export const SUPPRESSION_LIFT_ACTION = "notify.suppression.lift";
const UNSUBSCRIBE_TTL_DAYS = 90;

export interface NotifyChannels {
  email?: { port: EmailPort; brand: string };
  sms?: { port: SmsPort; senderId: string; dltEntityId: string };
  whatsapp?: { port: WhatsappPort };
  push?: { port: PushPort };
}

/** The slice of `SettingsService` NOTIFY reads (and writes, for preferences). */
export interface NotifySettings {
  get(ctx: KernelContext, key: string, scope?: { userId?: string }): Promise<unknown>;
  /**
   * Used in place of `get` where it is given. A wrapper hands it on (PR-LDC-89): without it, a
   * stored choice that cannot be used looks like "nobody set it".
   */
  explain?(ctx: KernelContext, key: string, scope?: { userId?: string }): Promise<ExplainedSetting>;
  set?(
    ctx: KernelContext,
    key: string,
    target: { tier: "USER"; scopeId: string },
    value: unknown,
  ): Promise<unknown>;
}

export interface NotifyServiceOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  catalogue: Catalogue;
  /** `customerContacts` of `connectors` finds a customer account's address by its id (PR-LD-56). */
  contacts: NotifyContacts;
  channels: NotifyChannels;
  /** FlagService: `kill.msg.<channel>` (IPB-02-83). */
  flags: { isOn(key: string): Promise<boolean> };
  /**
   * The group consent key (C-23), read through SECRETS: one for each environment, the same in every
   * product. With another key a withdrawal that comes from another product finds nobody (guide §7pw).
   */
  consentKey: SecretKey;
  /**
   * Keys that are read as well while the group's key is changed (PR-OH-49, guide §7ol): an address
   * that is blocked or withdrawn under one of them stays so. `loadConsentKeys` gives both.
   */
  otherConsentKeys?: readonly SecretKey[];
  settings?: NotifySettings;
  outbox?: OutboxWriter;
  /** Work Inbox for held resends (implemented by `@infrabyx/workflow`). */
  humanQueue?: HumanQueue;
  /** Who confirms a held resend (default the tenant's ORG_ADMIN role). */
  holdAssignee?: InboxItemInput["assignee"];
  /** The recipient's time zone (default Asia/Kolkata, A-07; OWNER-QUESTIONS #23). */
  timezone?: (ctx: KernelContext, recipientRef: string) => Promise<string | undefined>;
  /**
   * A narrower contact window for collection and recovery classes (`"HH:MM-HH:MM"` inside
   * 08:00–21:00 in the recipient's zone); a wider one is refused (OWNER-QUESTIONS #23).
   */
  contactWindow?: (
    ctx: KernelContext,
    cls: NotificationClass,
    recipientRef: string,
  ) => Promise<string | undefined>;
  /** Title texts by `title_key`, then locale; `{var}` placeholders are filled from `vars`. */
  messages?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Called with the Ecosystem `MarketingConsentUpdated` data the product publishes. */
  onConsentChanged?: (tx: Tx, data: Record<string, unknown>) => Promise<void>;
  /**
   * The tenant's own templates (PR-FBX-33; R1-D-69), consulted at every delivery: an object is
   * used, `undefined` falls back to the catalogue, `null` fails the delivery closed. The platform's
   * store is `TenantTemplateStore` (`store.resolver.resolve`; PR-LDC-27, R1-D-90).
   */
  templates?: TemplateResolver;
  /**
   * What a tenant's own HTML email may hold beyond its text (PR-EQ-040), checked at every delivery and
   * preview. Give `TenantTemplateStore` the same `lint.linkHosts`, and `lint.brandLogo: true` with `logo`.
   */
  emailTemplates?: {
    /** The hosts a link may lead to (exact or a subdomain), for written links and link variables. */
    linkHosts?: readonly string[];
    /** The logo for `<img src="{{brand_logo}}">`; null: the image's alt text takes its place. */
    logo?: (ctx: KernelContext) => Promise<EmailLogo | null>;
    /**
     * Turns `{{recipient_name}}` on (PR-LDC-91): what to write for a reader whose contact has no
     * name, or one that is no name, for example "colleague". Give `TenantTemplateStore`
     * `lint.recipientName: true` with it. The name comes from `contacts` and is never stored.
     */
    recipientName?: string | ((locale: string | null) => string);
  };
  /** The words this product adds to every notice, the platform's own included (PR-LDC-91). */
  notices?: NoticeDescriber;
  /**
   * The last question before a delivery leaves (PR-EQ-1011): may this still go? A rule of the product
   * can change between `send` and `dispatchDue`. `true` lets it go; a refusal settles it as `suppressed`
   * with the product's code. An error sends nothing: the delivery waits and is asked about again. Not
   * asked for a security message, nor for a code or a secret that goes out at once. It is asked for a
   * letter of `enqueueSecretTo`, and `vars` then holds `[redacted]` in place of the secret.
   */
  mayDeliver?: (ctx: KernelContext, d: DeliveryQuestion) => Promise<true | DeliveryRefusal>;
  /** Leave due deliveries for `dispatchDue` (a worker) instead of delivering after `send`. */
  deferDelivery?: boolean;
  /** Operational log of the dispatcher's cross-tenant reads (the ledger has them as well). */
  onServiceRead?: (r: ServiceReadRecord) => void;
  pseudonymKey?: SecretKey;
  /**
   * Inbound replies (PR-LDC-50): where attachments are quarantined and how they are scanned, and an
   * operational counter of dropped messages by reason (never given the body).
   */
  replies?: {
    storage: StoragePort;
    av: FileScanPort;
    onDrop?: (reason: InboundDropReason) => void;
  };
  /**
   * Email attachments (Udofin PR-UDF-055; R1-D-224): the tenant's STORAGE, from which each
   * attachment's bytes are read at send and checked against the request's SHA-256.
   */
  attachments?: { storage: StoragePort };
  /** Seals the secret of a letter that waits to be sent; `enqueueSecretTo` needs it (LDC-97). */
  fieldCrypto?: Pick<FieldCrypto, "encryptField" | "decryptFieldText">;
  now?: () => Date;
}

/** A message with a secret of the product's own (PR-LD-65). */
export interface SecretMessage {
  /** A class with `secret_variables` and a template for the channel. */
  class: string;
  /** The recipient as `contacts` knows them: the account's id, or an id of the product's own. */
  ref: string;
  channel: "sms" | "whatsapp" | "email";
  /** A value for each of the class's secret variables: 8 to 2000 printable characters, no space. */
  secrets: Record<string, string>;
  /** The other variables. They are stored. */
  vars?: Record<string, string | number>;
  locale?: string;
  idempotencyKey: string;
}

/** What `mayDeliver` is asked about; no address, only the reference. */
export interface DeliveryQuestion {
  deliveryId: string;
  notificationId: string;
  class: string;
  channel: NotifyChannel;
  recipientRef: string;
  vars: Readonly<Record<string, string | number | boolean>>;
  deepLink: string;
  locale: string | null;
}
/** Why a delivery may not go any more: a short code of the product, such as `case_closed`. */
export interface DeliveryRefusal {
  refused: string;
}
const REFUSAL_CODE = /^[a-z][a-z0-9_.-]{0,59}$/;
/** How long a delivery waits when the product's question could not be answered. */
const ASK_AGAIN_MINUTES = 5;

/** At most this many accepted replies per reply address (design §2). */
export const REPLY_TOKEN_MAX_USES = 50;

interface ReplyRow {
  id: string;
  thread_ref: string;
  recipient_ref: string;
  text: string;
  attachments: ReplyAttachment[];
  received_at: Date;
}

/** Thrown inside the accepting transaction to roll it back and drop or count the message. */
class ReplyOutcome extends Error {
  constructor(readonly outcome: InboundDropReason | "duplicate") {
    super(outcome);
  }
}

const outcome = (state: DeliveryState, reason?: string | null): SecretMessageResult => ({
  state,
  ...(reason ? { reason } : {}),
});

interface DeliveryRow {
  id: string;
  tenant_id: string;
  notification_id: string;
  recipient_ref: string;
  channel: NotifyChannel;
  state: DeliveryState;
  resend_class: "safe" | "hold";
  attempt: number;
  send_after: Date;
  adapter: string | null;
  vendor_ref: string | null;
  last_error_code: string | null;
  updated_at: Date;
  /** The receipt of an email sent with attachments (PR-UDF-055). */
  attachments?: AttachmentReceipt[] | null;
}
interface NotificationRow {
  id: string;
  class_id: string;
  deep_link: string;
  vars: Record<string, string | number | boolean>;
  locale: string | null;
  reply_thread_ref?: string | null;
  attachments?: NotificationAttachment[] | null;
}
/** One attached file as handed to the EMAIL adapter (PR-UDF-055). */
interface AttachmentReceipt {
  sha256: string;
  bytes: number;
}

const toRecord = (d: DeliveryRow): DeliveryRecord => ({
  deliveryId: d.id,
  recipient: d.recipient_ref,
  channel: d.channel,
  state: d.state,
  attempt: d.attempt,
  ...(d.adapter ? { adapter: d.adapter } : {}),
  ...(d.last_error_code ? { lastErrorCode: d.last_error_code } : {}),
  updatedAt: d.updated_at.toISOString(),
  ...(d.vendor_ref ? { vendorRef: d.vendor_ref } : {}),
  ...(d.attachments?.length ? { attachments: d.attachments } : {}),
});

/** A vendor outcome we cannot know: a timeout or the vendor down mid-call (IPB-PORT-002). */
const unknownOutcome = (e: unknown): boolean =>
  e instanceof PortError
    ? e.code === "IPB-PORT-002"
    : (e as { code?: string })?.code === "IPB-PORT-002";
const codeOf = (e: unknown): string => {
  const c = (e as { code?: unknown })?.code;
  return typeof c === "string" && /^[A-Z]{2,4}-[A-Z0-9]{2,6}-\d{3}$/.test(c) ? c : "error";
};

/** What routing vendor reports by reference did (PR-LDC-15). */
export interface RoutedReports {
  routed: number;
  /** References no delivery of that channel and adapter carries: dropped. */
  unknown: number;
  /** References found in more than one tenant: dropped (never applied to either). */
  ambiguous: number;
}

/** The most ids one `markRead` call takes. */
export const MARK_READ_MAX = 100;
const INAPP_ID = /^inm_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A person's own in-app list: users only, and never while impersonated (IPB-02-09 reads stay). */
function ownInbox(ctx: KernelContext): string {
  if (ctx.principal.type !== "user")
    throw new IpbError("IPB-UX-011", { detail: "only a person has an in-app list" });
  return ctx.principal.id;
}

/** One entry of an in-app digest (PR-FBX-1005 (b)). */
export interface DigestEntry {
  notificationId: string;
  classId: string;
  title: string;
  deepLink: string;
  createdAt: Date;
}
/** The most entries `digestEntries` answers. */
export const DIGEST_ENTRIES_MAX = 200;

/** Which due deliveries one run of `dispatchDue` takes; every one without these options. */
export interface DispatchDueOptions {
  /** At most this many deliveries (default 200). */
  limit?: number;
  /** Only these channels. */
  channels?: readonly NotifyChannel[];
  /** Only recipients whose reference starts with one of these (`["usr_"]`: signed-in users). */
  refPrefixes?: readonly string[];
}

/** What a setting holds that could not be read; no stored value is a symbol. */
const UNREADABLE = Symbol("unreadable");

export class NotifyService implements NotifyPort {
  readonly descriptor: AdapterDescriptor = {
    port: "NOTIFY",
    adapter: "notify",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };

  private readonly dispatcher: ServiceReader;
  private readonly unsubscribeReader: ServiceReader;
  private readonly replyReader: ServiceReader;
  constructor(private readonly o: NotifyServiceOptions) {
    const reader = (
      role: "SVC_NOTIFY_DISPATCH" | "SVC_NOTIFY_UNSUBSCRIBE" | "SVC_NOTIFY_REPLY",
      principalId: string,
    ) =>
      new ServiceReader({
        kernel: o.kernel,
        audit: o.audit,
        role,
        principalId,
        ...(o.onServiceRead ? { onRead: o.onServiceRead } : {}),
      });
    this.dispatcher = reader("SVC_NOTIFY_DISPATCH", NOTIFY_DISPATCH_PRINCIPAL_ID);
    this.unsubscribeReader = reader("SVC_NOTIFY_UNSUBSCRIBE", "svc_notify_unsubscribe");
    this.replyReader = reader("SVC_NOTIFY_REPLY", "svc_notify_reply");
    // A staff class's titles carry only its subject variables (R1-D-222): refused at boot.
    const names = noticeVariableFindings(o.notices?.variables ?? []);
    if (names.length) throw new Error(`notices.variables invalid: ${names.join("; ")}`);
    const titles = lintStaffTitles(o.catalogue.all(), o.messages ?? {});
    if (titles.length) throw new Error(`staff notification titles invalid: ${titles.join("; ")}`);
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  // -------------------------------------------------------------------------------- sending

  /** Send: record the notification and its deliveries, then deliver what is due now. */
  async send(ctx: KernelContext, req: NotificationRequest, _call?: PortCall): Promise<SendResult> {
    const plan = await this.plan(ctx, req);
    const res = await this.o.kernel.mutate(ctx, (tx) => this.write(tx, req, plan), {
      action: "notify.notification.create",
    });
    if (this.o.deferDelivery || res.replay) return res.result;
    for (const d of res.result.deliveries)
      if (d.state === "queued" && res.due.has(d.deliveryId)) await this.deliver(ctx, d.deliveryId);
    return this.result(ctx, res.result.notificationId);
  }

  /**
   * Record a notification inside the caller's transaction (for example a workflow timer); its
   * deliveries are left for `dispatchDue`, so nothing is sent if the caller rolls back.
   */
  async enqueue(tx: Tx, req: NotificationRequest): Promise<SendResult> {
    const plan = await this.plan(tx.ctx, req);
    return (await this.write(tx, req, plan)).result;
  }

  private async plan(ctx: KernelContext, raw: NotificationRequest, door: Door = "send") {
    const req = NotificationRequest.parse(raw);
    const cls = this.o.catalogue.get(req.class);
    // Staff classes go out only by role, with their variables checked (R1-D-222).
    if (door === "send" && isStaffClass(cls))
      throw new IpbError("IPB-NTF-007", {
        detail: `${cls.id} is a staff class: send it by role with notifyStaff`,
        meta: { reason: "staff_class", class: cls.id },
      });
    // `send` keeps every variable, for the dispatcher; a secret must not lie there (PR-LD-65).
    if (cls.secret_variables)
      throw new IpbError("IPB-NTF-003", {
        detail: `${cls.id} carries a secret: send it with sendSecretTo or enqueueSecretTo`,
        meta: { class: cls.id },
      });
    if (req.attachments) await this.admitAttachments(ctx, cls, req.attachments);
    const at = this.now();
    // What cannot be read never opens a channel (R1-D-631): see `strictChannels`.
    const org = await this.settingOr(ctx, "ntf.org.routing", isRecord, UNREADABLE);
    const bypass = await this.settingOr(ctx, "ntf.org.allow_quiet_hours_bypass", isBool, false);
    const plan: Array<{
      ref: string;
      channel: NotifyChannel;
      state: DeliveryState;
      sendAfter: Date;
    }> = [];
    let strict = false;
    for (const { ref } of req.to) {
      const user = ref.startsWith("usr_") ? { userId: ref } : undefined;
      const own = <T>(key: string, is: (v: unknown) => v is T) =>
        user ? this.settingOr(ctx, key, is, UNREADABLE, { scope: user }) : undefined;
      const prefs = await own("ntf.user.channels", isRecord);
      const quiet = await own("ntf.quiet_hours", isText);
      const unread = [org, prefs, quiet].includes(UNREADABLE);
      strict ||= unread;
      const routing = (org ?? {}) as Record<string, unknown>;
      const choice = (prefs ?? {}) as ChannelMatrix;
      const one = req.channel;
      const channels = unread
        ? strictChannels(cls).filter((c) => !one || c === one)
        : one
          ? namedChannel(cls, one, routing, choice)
          : effectiveChannels(cls, routing, choice);
      const tz = await this.o.timezone?.(ctx, ref);
      const window = isCollectionClass(cls)
        ? await this.o.contactWindow?.(ctx, cls, ref)
        : undefined;
      const t = timing(cls, at, {
        ...(tz ? { tz } : {}),
        ...(window ? { contactWindow: window } : {}),
        ...(user && quiet !== UNREADABLE ? { quietHours: str(quiet) } : {}),
        ...(user
          ? {
              digestTime: await this.settingOr(ctx, "ntf.user.digest_time", isText, undefined, {
                used: "default",
                scope: user,
              }),
            }
          : {}),
        orgAllowsBypass: bypass !== false,
      });
      for (const channel of channels) {
        let state: DeliveryState = t.mode === "digest" ? "digested" : "queued";
        if (await this.killed(channel)) state = "killed";
        plan.push({ ref, channel, state, sendAfter: t.mode === "now" ? at : t.at });
      }
    }
    if (plan.length === 0)
      // Nobody chose this: the sender may try again.
      throw new IpbError(strict ? "IPB-UX-016" : "IPB-NTF-003", {
        ...(req.channel && !strict
          ? { detail: `${cls.id} cannot go to anybody here by ${req.channel}` }
          : {}),
        meta: {
          class: cls.id,
          ...(req.channel ? { reason: "channel", channel: req.channel } : {}),
        },
      });
    if (plan.some((p) => p.channel === "sms" && p.state !== "killed"))
      await this.refuseOverlongSms(ctx, cls, req);
    return { req, cls, plan };
  }

  /**
   * PR-UDF-088 at the door: an SMS whose values DLT would not take is refused before anything is
   * written, with the template delivery would use. Any other problem with the SMS (no channel, no
   * template, a missing variable) is left for delivery, as before.
   */
  private async refuseOverlongSms(
    ctx: KernelContext,
    cls: NotificationClass,
    req: NotificationRequest,
  ): Promise<void> {
    const n: NotificationRow = {
      id: "request",
      class_id: cls.id,
      deep_link: cls.deep_link,
      vars: { ...(req.vars ?? {}) },
      locale: req.locale ?? null,
    };
    try {
      await this.smsMessage(ctx, cls, n);
    } catch (e) {
      if (e instanceof IpbError && e.code === "IPB-NTF-008") throw e;
    }
  }

  private async write(
    tx: Tx,
    req: NotificationRequest,
    p: Awaited<ReturnType<NotifyService["plan"]>>,
    ledger: Record<string, unknown> = {},
  ): Promise<{ result: SendResult; due: Set<string>; replay: boolean }> {
    const prior = await tx.query<{ id: string }>(
      "select id from notify.notification where idempotency_key = $1",
      [req.idempotencyKey],
    );
    if (prior.rows[0]) {
      const ds = await tx.query<DeliveryRow>(
        "select * from notify.delivery where notification_id = $1 order by created_at, id",
        [prior.rows[0].id],
      );
      await this.o.audit.record(tx, {
        action: "notify.notification.replay",
        resourceType: "notification",
        resourceId: prior.rows[0].id,
      });
      return {
        result: { notificationId: prior.rows[0].id, deliveries: ds.rows.map((d) => this.short(d)) },
        due: new Set(),
        replay: true,
      };
    }
    const id = newId("ntf");
    const said = await describeNotice(this.o.notices, tx, p.cls, req.vars, req.deepLink);
    if (isStaffClass(p.cls)) assertStaffVars(p.cls, said.vars, this.o.notices?.variables);
    await tx.query(
      `insert into notify.notification (id, tenant_id, class_id, idempotency_key, deep_link, vars, locale, created_by, reply_thread_ref, attachments)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb)`,
      [
        id,
        tx.ctx.tenantId,
        p.cls.id,
        req.idempotencyKey,
        said.deepLink,
        JSON.stringify(said.vars),
        req.locale ?? null,
        tx.ctx.principal.id,
        req.reply?.threadRef ?? null,
        req.attachments ? JSON.stringify(req.attachments) : null,
      ],
    );
    const deliveries: SendResult["deliveries"] = [];
    const due = new Set<string>();
    const now = this.now();
    for (const d of p.plan) {
      const dlv = newId("dlv");
      await tx.query(
        `insert into notify.delivery (id, tenant_id, notification_id, recipient_ref, channel, state, resend_class, send_after)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [dlv, tx.ctx.tenantId, id, d.ref, d.channel, d.state, p.cls.resend, d.sendAfter],
      );
      deliveries.push({ recipient: d.ref, channel: d.channel, state: d.state, deliveryId: dlv });
      if (d.state === "queued" && d.sendAfter <= now) due.add(dlv);
    }
    await this.o.audit.record(tx, {
      action: "notify.notification.create",
      resourceType: "notification",
      resourceId: id,
      after: {
        class: p.cls.id,
        recipients: req.to.length,
        // Hashes only: a file name may name a person (PR-UDF-055).
        ...(req.attachments ? { attachments: req.attachments.map((a) => a.sha256) } : {}),
        deliveries: Object.fromEntries(
          [...new Set(deliveries.map((d) => d.state))].map((s) => [
            s,
            deliveries.filter((d) => d.state === s).length,
          ]),
        ),
        ...ledger,
      },
    });
    return { result: { notificationId: id, deliveries }, due, replay: false };
  }

  // -------------------------------------------------------------------------------- staff

  /**
   * Notify everyone who holds one of `roles` in the context's tenant now (PR-UDF-052; R1-D-222):
   * record the notification and its deliveries, then deliver what is due, as `send` does. The
   * class must be a staff class; nobody holding the roles is the recorded outcome `no_recipients`.
   */
  async notifyStaff(ctx: KernelContext, raw: StaffNotificationRequest): Promise<StaffSendResult> {
    const req = StaffNotificationRequest.parse(raw);
    const res = await this.o.kernel.mutate(ctx, (tx) => this.recordStaff(tx, req), {
      action: "notify.notification.create",
    });
    const r = res.result;
    if (this.o.deferDelivery || res.replay || r.outcome === "no_recipients") return r;
    for (const d of r.deliveries)
      if (d.state === "queued" && res.due.has(d.deliveryId)) await this.deliver(ctx, d.deliveryId);
    return {
      ...(await this.result(ctx, r.notificationId)),
      outcome: r.outcome,
      recipients: r.recipients,
    };
  }

  /** `notifyStaff` inside the caller's transaction; deliveries are left for `dispatchDue`. */
  async enqueueStaff(tx: Tx, raw: StaffNotificationRequest): Promise<StaffSendResult> {
    return (await this.recordStaff(tx, StaffNotificationRequest.parse(raw))).result;
  }

  private async recordStaff(
    tx: Tx,
    req: StaffNotificationRequest,
  ): Promise<{ result: StaffSendResult; due: Set<string>; replay: boolean }> {
    const cls = this.o.catalogue.get(req.class);
    if (!isStaffClass(cls))
      throw new IpbError("IPB-NTF-007", {
        detail: `${cls.id} is not a staff class (audience: staff)`,
        meta: { reason: "not_staff_class", class: cls.id },
      });
    assertStaffVars(cls, req.vars);
    const prior = await tx.query<{ id: string }>(
      "select id from notify.notification where idempotency_key = $1",
      [req.idempotencyKey],
    );
    if (prior.rows[0]) {
      const ds = await tx.query<DeliveryRow>(
        "select * from notify.delivery where notification_id = $1 order by created_at, id",
        [prior.rows[0].id],
      );
      await this.o.audit.record(tx, {
        action: "notify.notification.replay",
        resourceType: "notification",
        resourceId: prior.rows[0].id,
      });
      const deliveries = ds.rows.map((d) => this.short(d));
      return {
        result: {
          notificationId: prior.rows[0].id,
          deliveries,
          outcome: deliveries.length ? "targeted" : "no_recipients",
          // Sorted by user id, as the first call's `staffHolders` answer is: delivery ids are ULIDs
          // whose random part is not monotonic within a millisecond, so `order by created_at, id`
          // is not insertion order (R1-D-234).
          recipients: byRecipient([...new Set(deliveries.map((d) => d.recipient))]),
        },
        due: new Set(),
        replay: true,
      };
    }
    const exclude = (req.exclude ?? []).map((e) => e.ref);
    const holders = await staffHolders(tx, tx.ctx.tenantId, req.roles, exclude);
    if (holders.length > MAX_STAFF_RECIPIENTS)
      throw new IpbError("IPB-NTF-007", {
        detail: `more than ${MAX_STAFF_RECIPIENTS} people hold ${req.roles.join(", ")}`,
        meta: { reason: "too_many_recipients", class: cls.id },
      });
    const ledger = { audience: "staff", roles: req.roles, targeted: holders };
    if (holders.length === 0) {
      const id = newId("ntf");
      await tx.query(
        `insert into notify.notification (id, tenant_id, class_id, idempotency_key, deep_link, vars, locale, created_by)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [
          id,
          tx.ctx.tenantId,
          cls.id,
          req.idempotencyKey,
          req.deepLink,
          JSON.stringify(req.vars),
          req.locale ?? null,
          tx.ctx.principal.id,
        ],
      );
      await this.o.audit.record(tx, {
        action: "notify.notification.create",
        resourceType: "notification",
        resourceId: id,
        after: {
          class: cls.id,
          recipients: 0,
          deliveries: {},
          outcome: "no_recipients",
          ...ledger,
        },
      });
      return {
        result: { notificationId: id, deliveries: [], outcome: "no_recipients", recipients: [] },
        due: new Set(),
        replay: false,
      };
    }
    const n: NotificationRequest = {
      class: cls.id,
      to: holders.map((ref) => ({ ref })),
      vars: req.vars,
      deepLink: req.deepLink,
      idempotencyKey: req.idempotencyKey,
      ...(req.locale ? { locale: req.locale } : {}),
    };
    const written = await this.write(tx, n, await this.plan(tx.ctx, n, "staff"), {
      outcome: "targeted",
      ...ledger,
    });
    return {
      ...written,
      result: { ...written.result, outcome: "targeted", recipients: byRecipient(holders) },
    };
  }

  /**
   * Send a one-time sign-in code now, on one channel, to the login being proven (customer sign-in,
   * R1-D-19). The class must be a `security` class with a template for the channel; its first
   * template variable is the code. The notification and delivery are recorded and ledgered as for
   * `send`, but the stored `vars` hold `[redacted]` in place of the code and the address is never
   * stored: the code exists only in this call. `kill.msg.<channel>` and the platform suppression
   * list apply. There is no resend and no hold: after an unknown outcome the customer asks for a
   * new code. The same idempotency key returns the first delivery's state without sending again.
   */
  async sendOneTimeCode(
    ctx: KernelContext,
    m: {
      class: string;
      /** Principal reference the delivery is recorded against (`cus:<idp user id>`). */
      recipientRef: string;
      channel: "sms" | "whatsapp" | "email";
      address: string;
      code: string;
      expiresAt: Date;
      locale?: string;
      idempotencyKey: string;
    },
  ): Promise<DeliveryState> {
    const cls = this.o.catalogue.get(m.class);
    if (!/^[0-9]{4,10}$/.test(m.code)) throw new RangeError("a one-time code is 4 to 10 digits");
    const minutes = Math.max(
      1,
      Math.round((m.expiresAt.getTime() - this.now().getTime()) / 60_000),
    );
    return this.sendToAddress(
      ctx,
      cls,
      m,
      { code: m.code, expires_minutes: minutes },
      { code: REDACTED, expires_minutes: minutes },
      { one_time_code: true },
    ).then((r) => r.state);
  }

  /**
   * Send one message with a secret of the product's own, such as the link of a letter to sign, to an
   * account by its id (LawDocs PR-LD-65). The address comes from `contacts` and reaches neither the
   * product nor a table; of each secret the stored `vars` hold `[redacted]`. One channel, at once, no
   * resend: when it was not sent, make a new secret and send again with a new idempotency key.
   */
  async sendSecretTo(ctx: KernelContext, m: SecretMessage): Promise<SecretMessageResult> {
    const { cls, stored } = this.secretMessage(m);
    const { ref, ...rest } = m;
    return this.sendToAddress(
      ctx,
      cls,
      { ...rest, recipientRef: ref },
      { ...(m.vars ?? {}), ...m.secrets },
      stored,
      { secret_message: true },
    );
  }

  /**
   * `sendSecretTo` for a letter that belongs to the caller's transaction (LDC-97; R1-D-799): nothing is
   * sent if the caller rolls back, and `dispatchDue` sends it, tries again and holds it as the class
   * says. Until then the secret waits sealed under the tenant's key, and nowhere in clear. It is gone
   * once the letter is settled, or when `expiresAt` has passed: then the letter is not sent
   * (`secret_expired`). Quiet hours and digests do not apply.
   */
  async enqueueSecretTo(
    tx: Tx,
    m: SecretMessage & {
      /** When the link or code stops working: in the future, `WAITING_SECRET_MAX_DAYS` at most. */
      expiresAt: Date;
    },
  ): Promise<{ notificationId: string; deliveryId: string; state: DeliveryState }> {
    const crypto = this.o.fieldCrypto;
    if (!crypto) throw new TypeError("enqueueSecretTo needs the option fieldCrypto");
    const { cls, stored } = this.secretMessage(m);
    this.assertSecretRoute(cls, m.channel);
    const wait = m.expiresAt.getTime() - this.now().getTime();
    if (!(wait > 0 && wait <= WAITING_SECRET_MAX_DAYS * 86_400_000))
      throw new RangeError(
        `expiresAt is in the future and at most ${WAITING_SECRET_MAX_DAYS} days away`,
      );
    const prior = await this.priorDelivery(tx, m.idempotencyKey);
    if (prior)
      return { notificationId: prior.notification_id, deliveryId: prior.id, state: prior.state };
    const said = await describeNotice(this.o.notices, tx, cls, stored, cls.deep_link);
    const d = await this.recordOne(tx, cls, m, m.ref, said.vars, said.deepLink, {
      resend: cls.resend,
      claimMinutes: null,
      ledger: { secret_message: true, waits: true },
    });
    const sealed = await crypto.encryptField(
      tx.ctx.tenantId,
      "SECRET",
      JSON.stringify(m.secrets),
      waitingSecret(d.id),
    );
    await tx.query(
      `insert into notify.waiting_secret (delivery_id, tenant_id, secret_enc, secret_key_id, expires_at)
       values ($1, $2, $3, $4, $5)`,
      [d.id, tx.ctx.tenantId, Buffer.from(sealed.enc), sealed.keyId, m.expiresAt],
    );
    return { notificationId: d.notification_id, deliveryId: d.id, state: d.state };
  }

  /** What is wrong with a message with a secret is said without the values. */
  private secretMessage(m: SecretMessage) {
    const cls = this.o.catalogue.get(m.class);
    const names = cls.secret_variables ?? [];
    const vars = m.vars ?? {};
    const given = Object.keys(m.secrets);
    if (
      !names.length ||
      given.length !== names.length ||
      !names.every((v) => Object.hasOwn(m.secrets, v))
    )
      throw new IpbError("IPB-NTF-003", {
        detail: `${cls.id} takes these secrets: ${names.join(", ") || "none"}`,
        meta: { class: cls.id },
      });
    for (const v of names) {
      const secret = m.secrets[v];
      if (typeof secret !== "string" || !SECRET_VALUE.test(secret))
        throw new RangeError(`${v} is 8 to 2000 printable characters without a space`);
      if (Object.values(vars).some((x) => String(x).includes(secret)))
        throw new RangeError(`the value of ${v} is also in vars, which are stored`);
    }
    const stored = { ...vars, ...Object.fromEntries(names.map((v) => [v, REDACTED])) };
    return { cls, stored };
  }

  private assertSecretRoute(cls: NotificationClass, channel: "sms" | "whatsapp" | "email"): void {
    if (cls.never_channels.includes(channel) || !cls.templates[channel])
      throw new IpbError("IPB-NTF-003", {
        detail:
          "a class with a secret goes out through sendSecretTo or enqueueSecretTo, on a channel it has a template for",
        meta: { class: cls.id, channel },
      });
  }

  /** The delivery an idempotency key already made, with the replay in the ledger. */
  private async priorDelivery(tx: Tx, idempotencyKey: string): Promise<DeliveryRow | undefined> {
    const prior = await tx.query<DeliveryRow>(
      `select d.* from notify.notification n join notify.delivery d on d.notification_id = n.id
        where n.idempotency_key = $1`,
      [idempotencyKey],
    );
    if (prior.rows[0])
      await this.o.audit.record(tx, {
        action: "notify.notification.replay",
        resourceType: "notification",
        resourceId: prior.rows[0].notification_id,
      });
    return prior.rows[0];
  }

  /** One notification with one delivery on one channel, due now. */
  private async recordOne(
    tx: Tx,
    cls: NotificationClass,
    m: { channel: NotifyChannel; idempotencyKey: string; locale?: string },
    recipientRef: string,
    stored: Record<string, unknown>,
    deepLink: string,
    o: {
      resend: "safe" | "hold";
      /** Taken by the caller from the start, for this long; null: any dispatcher may send it. */
      claimMinutes: number | null;
      ledger: Record<string, boolean>;
    },
  ): Promise<DeliveryRow> {
    const id = newId("ntf");
    await tx.query(
      `insert into notify.notification (id, tenant_id, class_id, idempotency_key, deep_link, vars, locale, created_by)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
      [
        id,
        tx.ctx.tenantId,
        cls.id,
        m.idempotencyKey,
        deepLink,
        JSON.stringify(stored),
        m.locale ?? null,
        tx.ctx.principal.id,
      ],
    );
    const d = (
      await tx.query<DeliveryRow>(
        `insert into notify.delivery (id, tenant_id, notification_id, recipient_ref, channel, state, resend_class, send_after, claimed_until)
         values ($1, $2, $3, $4, $5, 'queued', $6, now(), now() + make_interval(mins => $7)) returning *`,
        [newId("dlv"), tx.ctx.tenantId, id, recipientRef, m.channel, o.resend, o.claimMinutes],
      )
    ).rows[0] as DeliveryRow;
    await this.o.audit.record(tx, {
      action: "notify.notification.create",
      resourceType: "notification",
      resourceId: id,
      after: { class: cls.id, recipients: 1, deliveries: { queued: 1 }, ...o.ledger },
    });
    return d;
  }

  /**
   * Send a security notice now to an address that the caller holds and NOTIFY does not, such as a
   * login that was just removed from an account (PR-EQ-013; R1-D-557). As `sendOneTimeCode`: a
   * `security` class, one channel, the address never stored, no resend. `vars` are stored, so they
   * hold nothing that identifies the address beyond a masked hint.
   */
  async sendSecurityNotice(
    ctx: KernelContext,
    m: {
      class: string;
      recipientRef: string;
      channel: "sms" | "whatsapp" | "email";
      address: string;
      vars: Record<string, string | number>;
      locale?: string;
      idempotencyKey: string;
    },
  ): Promise<DeliveryState> {
    const cls = this.o.catalogue.get(m.class);
    return (await this.sendToAddress(ctx, cls, m, m.vars, m.vars, { security_notice: true })).state;
  }

  /** The common part: recorded with `stored`, sent with `live`, the address kept nowhere. */
  private async sendToAddress(
    ctx: KernelContext,
    cls: NotificationClass,
    m: {
      recipientRef: string;
      channel: "sms" | "whatsapp" | "email";
      /** Left out for a message with a secret: `contacts` finds it. */
      address?: string;
      locale?: string;
      idempotencyKey: string;
    },
    live: Record<string, string | number>,
    stored: Record<string, string | number>,
    ledger: Record<string, boolean>,
  ): Promise<SecretMessageResult> {
    const secret = cls.secret_variables !== undefined;
    if (secret && m.address === undefined) this.assertSecretRoute(cls, m.channel);
    else if (secret || cls.category !== "security" || !cls.templates[m.channel])
      throw new IpbError("IPB-NTF-003", {
        detail: secret
          ? "a class with a secret goes out through sendSecretTo or enqueueSecretTo"
          : "one-time codes and security notices go out through a security class with a template for the channel",
        meta: { class: cls.id, channel: m.channel },
      });
    const res = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const sandbox = sandboxes(tx.ctx, m.channel);
        const prior = await this.priorDelivery(tx, m.idempotencyKey);
        if (prior) return { d: prior, replay: true, sandbox };
        // Taken by this call from the start: a dispatcher has no code to send.
        const d = await this.recordOne(tx, cls, m, m.recipientRef, stored, cls.deep_link, {
          resend: "hold",
          claimMinutes: CLAIM_MINUTES,
          ledger,
        });
        return { d, replay: false, sandbox };
      },
      { action: "notify.notification.create" },
    );
    if (res.replay) return outcome(res.d.state, res.d.last_error_code);
    const d = res.d;
    const end = async (state: DeliveryState, error?: string) =>
      outcome(await this.settle(ctx, d, state, error ? { error } : {}), error);
    // A sandbox tenant: recorded, never sent (R1-D-87).
    if (res.sandbox) return end("sandboxed");
    if (await this.killed(m.channel)) return end("killed", "IPB-NTF-004");
    let to: { address: string; name?: string } | null;
    try {
      to =
        m.address === undefined
          ? await this.contact(ctx.tenantId, m.recipientRef, m.channel)
          : { address: m.address };
    } catch (e) {
      // Nobody could be asked: settled at once, because the secret exists only in this call.
      return end("failed", codeOf(e));
    }
    if (!to) return end("failed", "no_address");
    const hashes = this.hashesOf(KIND[m.channel], to.address);
    if (await this.suppressed(ctx, m.channel, hashes, cls)) return end("suppressed", "suppressed");
    const n: NotificationRow = {
      id: d.notification_id,
      class_id: cls.id,
      deep_link: cls.deep_link,
      vars: live,
      locale: m.locale ?? null,
    };
    try {
      const sent = await this.callChannel(ctx, d, n, cls, to.address, d.attempt, to.name);
      return outcome(await this.settle(ctx, d, sent.delivered ? "delivered" : "sent", sent));
    } catch (e) {
      return end("failed", codeOf(e));
    }
  }

  /**
   * Deliver one queued delivery that is due (dispatcher, or right after `send`). `null` when it is
   * not due, already settled, or another worker has it (PR-OH-22 (4)).
   */
  async deliver(ctx: KernelContext, deliveryId: string): Promise<DeliveryState | null> {
    if (!(await this.claim(ctx, deliveryId))) return null;
    try {
      return await this.deliverClaimed(ctx, deliveryId);
    } catch (e) {
      // Stopped before an outcome was recorded: the next run may take it at once.
      await this.unclaim(ctx, deliveryId).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Take a due delivery for this worker. Committed before any vendor call, so another worker sees
   * it; it runs out after `CLAIM_MINUTES`, so a worker that stopped does not keep the message.
   */
  private async claim(ctx: KernelContext, deliveryId: string): Promise<boolean> {
    const due = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (await tx.query(`select 1 from notify.delivery where ${DUE}`, [deliveryId])).rowCount,
    );
    if (!due) return false;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          `update notify.delivery
              set claimed_until = now() + make_interval(mins => $2), updated_at = now()
            where ${DUE}`,
          [deliveryId, CLAIM_MINUTES],
        );
        await this.o.audit.record(tx, {
          action: "notify.delivery.claim",
          resourceType: "delivery",
          resourceId: deliveryId,
          after: { claimed: r.rowCount === 1 },
        });
        return r.rowCount === 1;
      },
      { action: "notify.delivery.claim" },
    );
  }

  private async unclaim(ctx: KernelContext, deliveryId: string): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update notify.delivery set claimed_until = null, updated_at = now() where id = $1 and state = 'queued'",
          [deliveryId],
        );
        await this.o.audit.record(tx, {
          action: "notify.delivery.release",
          resourceType: "delivery",
          resourceId: deliveryId,
        });
      },
      { action: "notify.delivery.release" },
    );
  }

  /** The product or the key could not be asked: the delivery stays queued, and the others go first. */
  private async askAgain(ctx: KernelContext, d: DeliveryRow, reason?: string): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `update notify.delivery set claimed_until = null, updated_at = now(),
                  send_after = now() + make_interval(mins => $2)
            where id = $1 and state = 'queued'`,
          [d.id, ASK_AGAIN_MINUTES],
        );
        await this.o.audit.record(tx, {
          action: "notify.delivery.ask_again",
          resourceType: "delivery",
          resourceId: d.id,
          after: { minutes: ASK_AGAIN_MINUTES, ...(reason ? { reason } : {}) },
        });
      },
      { action: "notify.delivery.ask_again" },
    );
  }

  private async deliverClaimed(
    ctx: KernelContext,
    deliveryId: string,
  ): Promise<DeliveryState | null> {
    const loaded = await this.o.kernel.read(ctx, async (tx) => {
      const d = (
        await tx.query<DeliveryRow>(
          "select * from notify.delivery where id = $1 and state = 'queued'",
          [deliveryId],
        )
      ).rows[0];
      if (!d) return null;
      const n = (
        await tx.query<NotificationRow>("select * from notify.notification where id = $1", [
          d.notification_id,
        ])
      ).rows[0] as NotificationRow;
      // The kernel's flag for this tenant, never the caller's (R1-D-87).
      return { d, n, sandbox: sandboxes(tx.ctx, d.channel) };
    });
    if (!loaded) return null;
    const { d, n, sandbox } = loaded;
    const hidden = this.o.catalogue.has(n.class_id)
      ? this.o.catalogue.get(n.class_id).secret_variables
      : undefined;
    let secrets: Record<string, string> | undefined;
    if (["code", ...(hidden ?? [])].some((v) => n.vars?.[v] === REDACTED)) {
      let waits: Awaited<ReturnType<NotifyService["openWaiting"]>>;
      try {
        waits = await this.openWaiting(ctx, d.id);
      } catch {
        // The key could not be reached: the letter keeps its place, and the others go on.
        await this.askAgain(ctx, d, "secret_not_opened");
        return null;
      }
      // Nothing waits: the sender stopped before its code or secret went out, so nothing is sent.
      if (typeof waits !== "object") return this.settle(ctx, d, "failed", { error: waits });
      secrets = waits;
    }
    // A sandbox tenant: recorded and ledgered, never handed to an adapter (R1-D-87).
    if (sandbox) return this.settle(ctx, d, "sandboxed", {});
    const cls = this.o.catalogue.get(n.class_id);
    if (await this.killed(d.channel))
      return this.settle(ctx, d, "killed", { error: "IPB-NTF-004" });
    // Addresses are resolved here and never leave this call.
    let address: string | null = null;
    let name: string | undefined;
    if (d.channel === "email" || d.channel === "sms" || d.channel === "whatsapp") {
      const c = await this.contact(ctx.tenantId, d.recipient_ref, d.channel);
      if (!c) return this.settle(ctx, d, "failed", { error: "no_address" });
      address = c.address;
      name = c.name;
      const hashes = this.hashesOf(KIND[d.channel], address);
      if (await this.suppressed(ctx, d.channel, hashes, cls))
        return this.settle(ctx, d, "suppressed", { error: "suppressed" });
      if (cls.category === "marketing" && !(await this.consented(ctx, hashes, cls)))
        return this.settle(ctx, d, "suppressed", { error: "no_consent" });
    }
    if (this.o.mayDeliver && cls.category !== "security") {
      let said: true | DeliveryRefusal;
      try {
        said = await this.o.mayDeliver(ctx, {
          deliveryId: d.id,
          notificationId: n.id,
          class: cls.id,
          channel: d.channel,
          recipientRef: d.recipient_ref,
          vars: n.vars,
          deepLink: n.deep_link,
          locale: n.locale,
        });
      } catch {
        await this.askAgain(ctx, d);
        return null;
      }
      // Anything but a plain `true` is a no.
      if (said !== true) {
        const code: unknown = (said as DeliveryRefusal | undefined)?.refused;
        return this.settle(ctx, d, "suppressed", {
          error: typeof code === "string" && REFUSAL_CODE.test(code) ? code : "refused_by_product",
        });
      }
    }
    // Only the call itself sees the secret; what is written down afterwards comes from `n`.
    const live = secrets ? { ...n, vars: { ...n.vars, ...secrets } } : n;
    for (let attempt = d.attempt; ; attempt++) {
      try {
        const sent = await this.callChannel(ctx, d, live, cls, address, attempt, name);
        return this.settle(ctx, d, sent.delivered ? "delivered" : "sent", { attempt, ...sent });
      } catch (e) {
        if (!unknownOutcome(e)) {
          const state = await this.settle(ctx, d, "failed", { attempt, error: codeOf(e) });
          await this.tellOfRefusal(ctx, cls, d, n, e);
          return state;
        }
        if (cls.resend === "safe" && attempt < 2) continue;
        if (cls.resend === "safe")
          return this.settle(ctx, d, "failed", { attempt, error: codeOf(e) });
        return this.hold(ctx, d, n, attempt, codeOf(e));
      }
    }
  }

  /** The secret that waits for this delivery, opened, or why there is none. */
  private async openWaiting(
    ctx: KernelContext,
    deliveryId: string,
  ): Promise<Record<string, string> | "code_lost" | "secret_expired"> {
    const row = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<{ secret_enc: Buffer; secret_key_id: string; expires_at: Date }>(
            "select secret_enc, secret_key_id, expires_at from notify.waiting_secret where delivery_id = $1",
            [deliveryId],
          )
        ).rows[0],
    );
    if (!row) return "code_lost";
    if (row.expires_at <= this.now()) return "secret_expired";
    const crypto = this.o.fieldCrypto;
    if (!crypto) throw new TypeError("a letter with a waiting secret needs the option fieldCrypto");
    const text = await crypto.decryptFieldText(
      ctx.tenantId,
      { enc: new Uint8Array(row.secret_enc), keyId: row.secret_key_id, alg: "aes-256-gcm" },
      waitingSecret(deliveryId),
    );
    return JSON.parse(text) as Record<string, string>;
  }

  private async contact(tenantId: string, ref: string, channel: "email" | "sms" | "whatsapp") {
    const c = await this.o.contacts.resolve({ ref }, channel, { tenantId });
    return c && { ...c, address: typeof c.address === "string" ? c.address : c.address.open() };
  }

  private async callChannel(
    ctx: KernelContext,
    d: DeliveryRow,
    n: NotificationRow,
    cls: NotificationClass,
    address: string | null,
    attempt: number,
    name?: string,
  ): Promise<{
    adapter?: string;
    vendorRef?: string;
    delivered?: boolean;
    attachments?: AttachmentReceipt[];
  }> {
    const call: PortCall = { idempotencyKey: `${d.id}:${attempt}` };
    switch (d.channel) {
      case "inapp": {
        await this.o.kernel.mutate(
          ctx,
          async (tx) => {
            const id = newId("inm");
            // Once per delivery, and so once per notification and person (PR-OH-22 (4)).
            const r = await tx.query(
              `insert into notify.inapp_message (id, tenant_id, user_ref, notification_id, class_id, title, deep_link, delivery_id)
               values ($1, $2, $3, $4, $5, $6, $7, $8)
               on conflict (delivery_id) where delivery_id is not null do nothing`,
              [
                id,
                ctx.tenantId,
                d.recipient_ref,
                n.id,
                cls.id,
                this.title(cls, "inapp", n),
                n.deep_link,
                d.id,
              ],
            );
            await this.o.audit.record(tx, {
              action: "notify.inapp.create",
              resourceType: "inapp_message",
              resourceId: r.rowCount ? id : "existing",
            });
          },
          { action: "notify.inapp.create" },
        );
        return { adapter: "inapp", delivered: true };
      }
      case "push": {
        const p = this.o.channels.push;
        if (!p) throw notConfigured("PUSH");
        const r = await notifyContext.run(ctx, () =>
          p.port.send(
            [d.recipient_ref],
            { title: this.title(cls, "push", n), deepLink: n.deep_link },
            call,
          ),
        );
        const ok = r.tickets.find((t) => t.status === "accepted");
        if (!ok && r.tickets.length)
          throw new PortError("IPB-PORT-001", "PUSH", {
            adapter: p.port.descriptor.adapter,
            detail: "no device accepted the push",
          });
        if (!r.tickets.length)
          throw new PortError("IPB-PORT-001", "PUSH", {
            adapter: p.port.descriptor.adapter,
            detail: "no registered device",
          });
        return {
          adapter: p.port.descriptor.adapter,
          ...(ok?.vendorId ? { vendorRef: ok.vendorId } : {}),
        };
      }
      case "email": {
        const { port, message } = await this.emailMessage(ctx, cls, n, RESOLVE, name);
        // Attachments are read and checked before the reply token or any vendor call (PR-UDF-055).
        const att = n.attachments?.length
          ? await this.attachmentFiles(ctx, port, n.attachments)
          : undefined;
        const replyTo = await this.replyTo(ctx, d, n, address as string);
        const r = await port.send(
          {
            to: [address as string],
            ...message,
            ...(att ? { files: att.files } : {}),
            ...(replyTo ? { replyTo } : {}),
          },
          att?.confidential ? { ...call, dataClass: "CONFIDENTIAL" } : call,
        );
        return {
          adapter: port.descriptor.adapter,
          vendorRef: r.messageId,
          ...(att ? { attachments: att.receipt } : {}),
        };
      }
      case "sms": {
        const { port, message } = await this.smsMessage(ctx, cls, n);
        const r = await port.send({ to: address as string, ...message }, call);
        return { adapter: port.descriptor.adapter, vendorRef: r.messageId };
      }
      case "whatsapp": {
        const { port, message } = await this.whatsappMessage(ctx, cls, n);
        const r = await port.sendTemplate({ to: address as string, ...message }, call);
        return { adapter: port.descriptor.adapter, vendorRef: r.messageId };
      }
    }
  }

  // The message each channel's port is handed, without the address: built once for delivery and
  // for `previewTemplate`, so a preview is exactly what delivery sends (PR-LDC-27; R1-D-90).

  /**
   * Admit a request's attachments before anything is written (PR-UDF-055; R1-D-224): the tenant's
   * `ntf.email.attachments.enabled`, a STORAGE port, an urgent class that may email (attachments
   * go with the immediate email, never a digest or marketing), and keys in the caller's tenant.
   */
  private async admitAttachments(
    ctx: KernelContext,
    cls: NotificationClass,
    list: readonly NotificationAttachment[],
  ): Promise<void> {
    const off = (reason: string, detail: string) =>
      new PortError("IPB-PORT-001", "NOTIFY", {
        adapter: "notify",
        detail,
        meta: { reason, definite: true },
      });
    if ((await this.settingOr(ctx, "ntf.email.attachments.enabled", isBool, false)) !== true)
      throw off("attachments_off", "attachments are off (ntf.email.attachments.enabled)");
    if (!this.o.attachments) throw off("unsupported", "NOTIFY has no STORAGE for attachments");
    if (!cls.urgent || cls.category === "marketing" || cls.never_channels.includes("email"))
      throw off(
        "attachments_class",
        "attachments go only with the immediate email of an urgent, non-marketing class",
      );
    for (const a of list)
      if (a.storageKey.split("/")[1] !== ctx.tenantId)
        throw new PortError("IPB-PORT-003", "NOTIFY", {
          adapter: "notify",
          detail: "an attachment must be stored in the caller's tenant",
          meta: { reason: "tenant", definite: true },
        });
  }

  /**
   * Read each attachment from STORAGE and check it before the adapter is called (PR-UDF-055;
   * R1-D-224): the adapter must declare `attachments: "native"`; the object must be GENERAL or
   * PUBLIC_ASSETS (CONFIDENTIAL only with the platform's `ntf.email.attachments.confidential`
   * and an `IN` adapter that carries CONFIDENTIAL), outside any compartment, of the declared type
   * by its stored type and its magic number, with exactly the request's SHA-256, and 10 MiB
   * together at most. The bytes go to the adapter as read, never re-encoded.
   */
  private async attachmentFiles(
    ctx: KernelContext,
    port: EmailPort,
    refs: readonly NotificationAttachment[],
  ): Promise<{ files: EmailAttachment[]; receipt: AttachmentReceipt[]; confidential: boolean }> {
    const d = port.descriptor;
    if (d.capabilities?.attachments !== "native")
      throw new PortError("IPB-PORT-001", "EMAIL", {
        adapter: d.adapter,
        detail: "the EMAIL adapter cannot send attachments",
        meta: { reason: "unsupported", definite: true },
      });
    const storage = this.o.attachments?.storage;
    if (!storage) throw notConfigured("STORAGE");
    const refuse = (reason: string, detail: string) =>
      new PortError("IPB-PORT-003", "EMAIL", {
        adapter: d.adapter,
        detail,
        meta: { reason, definite: true },
      });
    const confidentialAllowed =
      (await this.settingOr(ctx, "ntf.email.attachments.confidential", isBool, false)) === true;
    const files: EmailAttachment[] = [];
    const receipt: AttachmentReceipt[] = [];
    let total = 0;
    let confidential = false;
    for (const a of refs) {
      if (a.storageKey.split("/")[1] !== ctx.tenantId)
        throw refuse("tenant", "an attachment must be stored in the caller's tenant");
      const o = await storage.get(a.storageKey);
      const bucket = o.meta.bucketClass;
      if (o.meta.compartment) throw refuse("class", "a compartment's document is never attached");
      if (bucket === "CONFIDENTIAL") {
        if (!confidentialAllowed)
          throw refuse("class", "a CONFIDENTIAL document goes by its deep link, not attached");
        if (d.residency !== "IN" || !atLeast(d.maxDataClass, "CONFIDENTIAL"))
          throw refuse("class", "the EMAIL adapter does not carry CONFIDENTIAL content in India");
        confidential = true;
      } else if (bucket !== "GENERAL" && bucket !== "PUBLIC_ASSETS")
        throw refuse("class", `a ${bucket} object is never attached`);
      const stored = o.meta.contentType?.split(";")[0]?.trim().toLowerCase();
      if (stored !== a.mediaType || emailAttachmentTypeOf(o.body) !== a.mediaType)
        throw refuse("type", "the attachment is not of its declared type");
      if (sha256Hex(o.body) !== a.sha256)
        throw refuse("sha256", "the stored bytes do not match the attachment's SHA-256");
      total += o.body.byteLength;
      if (total > EMAIL_ATTACHMENT_LIMITS.maxBytes)
        throw refuse("size", "attachments exceed 10 MiB together");
      files.push({
        filename: a.filename,
        contentType: a.mediaType,
        sha256: a.sha256,
        body: o.body,
      });
      receipt.push({ sha256: a.sha256, bytes: o.body.byteLength });
    }
    return { files, receipt, confidential };
  }

  private async emailMessage(
    ctx: KernelContext,
    cls: NotificationClass,
    n: NotificationRow,
    given: Given = RESOLVE,
    name?: string,
  ): Promise<{
    port: EmailPort;
    source: TemplateSource;
    message: Omit<EmailMessage, "to">;
  }> {
    const e = this.o.channels.email;
    const own =
      given === RESOLVE
        ? await this.template(ctx, cls, "email", n.locale)
        : checked(cls, "email", given);
    const key = own ? own.key : cls.templates.email?.key;
    if (!e || !key) throw notConfigured("EMAIL");
    const et = this.o.emailTemplates;
    const wantsLogo = own?.content?.html?.includes(BRAND_LOGO_VARIABLE) === true;
    const content = own?.content
      ? renderEmailTemplate(
          cls,
          own.content,
          { ...(n.vars ?? {}), ...this.reader(cls, n, name) },
          {
            ...(et?.linkHosts ? { linkHosts: et.linkHosts } : {}),
            ...(this.o.notices ? { noticeVariables: this.o.notices.variables } : {}),
            ...(et?.recipientName !== undefined ? { recipientName: true } : {}),
            ...(et?.logo ? { brandLogo: true } : {}),
          },
          wantsLogo && et?.logo ? await et.logo(ctx) : null,
        )
      : undefined;
    if (content && e.port.descriptor.capabilities?.content !== "native")
      throw new PortError("IPB-PORT-001", "EMAIL", {
        adapter: e.port.descriptor.adapter,
        detail: "the EMAIL adapter cannot send a tenant's own content",
        meta: { reason: "content_unsupported", definite: true },
      });
    return {
      port: e.port,
      source: own ? "tenant" : "catalogue",
      message: {
        template: key,
        vars: n.vars ?? {},
        brand: e.brand,
        tags: emailTags(cls.id),
        ...(content ? { content } : {}),
      },
    };
  }

  /** `recipient_name` for one reader, where the product turned it on and the class has no own. */
  private reader(
    cls: NotificationClass,
    n: NotificationRow,
    name: string | undefined,
  ): { [RECIPIENT_NAME_VARIABLE]?: string } {
    const other = this.o.emailTemplates?.recipientName;
    if (other === undefined || templateVariables(cls).includes(RECIPIENT_NAME_VARIABLE)) return {};
    return {
      [RECIPIENT_NAME_VARIABLE]:
        greetingName(name) ?? (typeof other === "string" ? other : other(n.locale)),
    };
  }

  private async smsMessage(
    ctx: KernelContext,
    cls: NotificationClass,
    n: NotificationRow,
    given: Given = RESOLVE,
  ): Promise<{ port: SmsPort; source: TemplateSource; message: Omit<SmsMessage, "to"> }> {
    const s = this.o.channels.sms;
    const own =
      given === RESOLVE
        ? await this.template(ctx, cls, "sms", n.locale)
        : checked(cls, "sms", given);
    const t = own
      ? { id: own.dltTemplateId, vars: own.vars, sender: own.senderId, entity: own.dltEntityId }
      : cls.templates.sms && s
        ? {
            ...catalogueSms(cls.templates.sms, n.locale),
            sender: s.senderId,
            entity: s.dltEntityId,
          }
        : null;
    if (!s || !t) throw notConfigured("SMS");
    return {
      port: s.port,
      source: own ? "tenant" : "catalogue",
      message: {
        templateId: t.id,
        vars: smsVars(classValues(this.o.notices, cls, n.vars ?? {}), t.vars, cls.id),
        senderId: t.sender,
        dltEntityId: t.entity,
      },
    };
  }

  private async whatsappMessage(
    ctx: KernelContext,
    cls: NotificationClass,
    n: NotificationRow,
    given: Given = RESOLVE,
  ): Promise<{
    port: WhatsappPort;
    source: TemplateSource;
    message: Omit<WhatsappTemplateMessage, "to">;
  }> {
    const w = this.o.channels.whatsapp;
    const own =
      given === RESOLVE
        ? await this.template(ctx, cls, "whatsapp", n.locale)
        : checked(cls, "whatsapp", given);
    const c = cls.templates.whatsapp;
    const t = own
      ? { name: own.name, lang: own.lang, vars: own.vars }
      : c
        ? {
            name: c.name,
            lang: n.locale && c.lang.includes(n.locale) ? n.locale : (c.lang[0] as string),
            vars: c.vars,
          }
        : null;
    if (!w || !t) throw notConfigured("WHATSAPP");
    return {
      port: w.port,
      source: own ? "tenant" : "catalogue",
      message: {
        templateName: t.name,
        lang: t.lang,
        components: [
          {
            type: "body",
            parameters: positional(
              classValues(this.o.notices, cls, n.vars ?? {}),
              t.vars,
              cls.id,
            ).map((v) => ({
              type: "text",
              text: String(v),
            })),
          },
        ],
      },
    };
  }

  /**
   * The tenant's own template (PR-FBX-33; R1-D-69): `undefined` when there is no resolver or it
   * defers to the catalogue; `null` from the resolver fails the delivery closed (IPB-04-28).
   */
  private async template<C extends "email" | "sms" | "whatsapp">(
    ctx: KernelContext,
    cls: NotificationClass,
    channel: C,
    locale: string | null,
  ): Promise<Extract<ResolvedTemplate, { channel: C }> | undefined> {
    if (!this.o.templates) return undefined;
    return checked(cls, channel, await this.o.templates(ctx, cls, channel, locale));
  }

  /**
   * Preview one channel for the caller's tenant exactly as delivery would send it (PR-LDC-27;
   * R1-D-90): the tenant's template through the resolver (or `template`, for example a proposed
   * version from `TenantTemplateStore.resolvedOf`), rendered by the same code, with the same
   * refusals (a template that fails the lint, a missing variable, `null`). Nothing is sent or
   * recorded; the message carries no address.
   */
  async previewTemplate(
    ctx: KernelContext,
    classId: string,
    channel: "email" | "sms" | "whatsapp",
    locale: string | null,
    vars: Readonly<Record<string, string | number | boolean>>,
    opts: { template?: ResolvedTemplate | null | undefined } = {},
  ): Promise<ChannelPreview> {
    const cls = this.o.catalogue.get(classId);
    const n: NotificationRow = {
      id: "preview",
      class_id: cls.id,
      deep_link: cls.deep_link,
      vars: { ...vars },
      locale,
    };
    const given: Given = "template" in opts ? opts.template : RESOLVE;
    if (channel === "email") {
      const { source, message } = await this.emailMessage(ctx, cls, n, given);
      return { channel, source, message };
    }
    if (channel === "sms") {
      const { source, message } = await this.smsMessage(ctx, cls, n, given);
      return { channel, source, message };
    }
    const { source, message } = await this.whatsappMessage(ctx, cls, n, given);
    return { channel, source, message };
  }

  private async settle(
    ctx: KernelContext,
    d: DeliveryRow,
    state: DeliveryState,
    o: {
      attempt?: number;
      adapter?: string;
      vendorRef?: string;
      error?: string;
      inboxItemId?: string;
      attachments?: AttachmentReceipt[];
    },
  ): Promise<DeliveryState> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `with gone as (${FORGET_SECRET})
           update notify.delivery set state = $2, attempt = $3, adapter = coalesce($4, adapter),
                  vendor_ref = coalesce($5, vendor_ref), last_error_code = $6,
                  inbox_item_id = coalesce($7, inbox_item_id),
                  attachments = coalesce($8::jsonb, attachments), updated_at = now()
            where id = $1`,
          [
            d.id,
            state,
            o.attempt ?? d.attempt,
            o.adapter ?? null,
            o.vendorRef ?? null,
            o.error ?? null,
            o.inboxItemId ?? null,
            o.attachments ? JSON.stringify(o.attachments) : null,
          ],
        );
        await this.o.audit.record(tx, {
          action: `notify.delivery.${state}`,
          resourceType: "delivery",
          resourceId: d.id,
          before: { state: d.state },
          after: {
            state,
            channel: d.channel,
            attempt: o.attempt ?? d.attempt,
            ...(o.error ? { error: o.error } : {}),
            // The receipt: the SHA-256 of each file the adapter accepted (PR-UDF-055).
            ...(o.attachments ? { attachments: o.attachments.map((a) => a.sha256) } : {}),
          },
        });
      },
      { action: `notify.delivery.${state}` },
    );
    return state;
  }

  /** The tenant's own template behind a definite failure, when it was the template that was refused. */
  private async refusedTemplate(
    ctx: KernelContext,
    cls: NotificationClass,
    d: DeliveryRow,
    n: NotificationRow,
    e: unknown,
  ): Promise<{ refused?: RefusedTemplate }> {
    const reason = e instanceof IpbError ? String(e.meta?.reason ?? "") : "";
    const ch = d.channel;
    if (!TEMPLATE_REFUSALS.has(reason) || !this.o.templates) return {};
    if (ch !== "email" && ch !== "sms" && ch !== "whatsapp") return {};
    let source: ResolvedTemplate["source"];
    try {
      const t = await this.o.templates(ctx, cls, ch, n.locale);
      // The catalogue's own template is the product's to mend, not the tenant's.
      if (t === undefined) return {};
      source = t?.source;
    } catch (again) {
      source = again instanceof TemplateUnavailable ? again.source : undefined;
    }
    return { refused: { classId: cls.id, channel: ch, reason, ...source } };
  }

  /**
   * After the delivery has settled, and in a transaction of its own: a notice that cannot be written
   * (a Work Inbox that is down) must never keep the delivery, or the queue behind it, waiting. It is
   * tried again at the next refused delivery.
   */
  private async tellOfRefusal(
    ctx: KernelContext,
    cls: NotificationClass,
    d: DeliveryRow,
    n: NotificationRow,
    e: unknown,
  ): Promise<void> {
    const { refused } = await this.refusedTemplate(ctx, cls, d, n, e);
    if (!refused) return;
    const action = "notify.template.refused";
    try {
      await this.o.kernel.mutate(ctx, (tx) => this.tellOwner(tx, ctx, d, refused), { action });
    } catch (failed) {
      await this.o.kernel
        .mutate(
          ctx,
          (tx) =>
            this.o.audit.record(tx, {
              action: "notify.template.notice_failed",
              resourceType: "notification_template",
              resourceId: refused.templateId ?? "none",
              after: { class_id: cls.id, channel: d.channel, error: codeOf(failed) },
            }),
          { action: "notify.template.notice_failed" },
        )
        .catch(() => undefined);
    }
  }

  /**
   * Tell the person who proposed the template, and the organisation's administrators in case that
   * person has left, that its messages are not going out (R1-D-592): one Work Inbox item each, again
   * after a day while it still fails. Without a Work Inbox the owner gets an in-app message.
   */
  private async tellOwner(
    tx: Tx,
    ctx: KernelContext,
    d: DeliveryRow,
    r: RefusedTemplate,
  ): Promise<void> {
    const ref = r.templateId ?? "none";
    const first = await tx.query(
      `insert into notify.template_notice as t (tenant_id, class_id, channel, template_ref)
       values ($1, $2, $3, $4)
       on conflict (tenant_id, class_id, channel, template_ref) do update set noticed_at = now()
         where t.noticed_at < now() - interval '24 hours'
       returning class_id`,
      [ctx.tenantId, r.classId, r.channel, ref],
    );
    if (!first.rowCount) return;
    const title = `Not sent: the ${r.channel} template of ${r.classId} is refused`;
    const deepLink = r.templateId
      ? `/notifications/templates/${r.templateId}`
      : "/notifications/templates";
    const people = [
      ...(r.ownerId ? [{ kind: "user" as const, id: r.ownerId }] : []),
      { kind: "role" as const, id: "ORG_ADMIN" },
    ];
    if (this.o.humanQueue)
      for (const assignee of people)
        await this.o.humanQueue.raise(tx, {
          type: "task",
          productModule: "notify",
          recordRef: r.templateId ?? d.id,
          title,
          assignee,
          severity: "critical",
          actionHint: "correct_template",
          deepLink,
          helpKey: "hlp.notify.template_refused",
        });
    else if (r.ownerId)
      await tx.query(
        `insert into notify.inapp_message (id, tenant_id, user_ref, notification_id, class_id, title, deep_link)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          newId("inm"),
          ctx.tenantId,
          r.ownerId,
          d.notification_id,
          r.classId,
          title.slice(0, 200),
          deepLink,
        ],
      );
    await this.o.audit.record(tx, {
      action: "notify.template.refused",
      resourceType: "notification_template",
      resourceId: ref,
      after: { class_id: r.classId, channel: r.channel, reason: r.reason },
    });
  }

  /** `hold` class with an unknown outcome: never resent; a person confirms or discards (PL2-D-65). */
  private async hold(
    ctx: KernelContext,
    d: DeliveryRow,
    n: NotificationRow,
    attempt: number,
    error: string,
  ): Promise<DeliveryState> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const item = await this.o.humanQueue?.raise(tx, {
          type: "task",
          productModule: "notify",
          recordRef: d.id,
          title: `Confirm resend: ${n.class_id} by ${d.channel}`,
          assignee: this.o.holdAssignee ?? { kind: "role", id: "ORG_ADMIN" },
          severity: "warning",
          actionHint: "confirm_resend",
          deepLink: `/notifications/deliveries/${d.id}`,
          helpKey: "hlp.notify.held_resend",
        });
        await tx.query(
          `update notify.delivery set state = 'held', claimed_until = null, attempt = $2, last_error_code = $3, inbox_item_id = $4, updated_at = now()
            where id = $1`,
          [d.id, attempt, error, item?.id ?? null],
        );
        await this.o.audit.record(tx, {
          action: "notify.delivery.held",
          resourceType: "delivery",
          resourceId: d.id,
          before: { state: d.state },
          after: { state: "held", attempt, error },
        });
        await this.emit(tx, "NotificationHeld", {
          notification_id: n.id,
          delivery_id: d.id,
          class_id: n.class_id,
          channel: d.channel,
          inbox_item_id: item?.id ?? "none",
        });
      },
      { action: "notify.delivery.held" },
    );
    return "held";
  }

  /** A person's decision on a held delivery: resend once more, or discard. Ledgered. */
  async decideHeld(
    ctx: KernelContext,
    deliveryId: string,
    decision: "resend" | "discard",
  ): Promise<DeliveryState | null> {
    const d = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<DeliveryRow>(
          `with gone as (${FORGET_SECRET} and $2 = 'failed')
           update notify.delivery set state = $2, attempt = least(attempt + $3, 3), send_after = now(),
                  last_error_code = $4, updated_at = now()
            where id = $1 and state = 'held' returning *`,
          [
            deliveryId,
            decision === "resend" ? "queued" : "failed",
            decision === "resend" ? 1 : 0,
            decision === "resend" ? null : "discarded",
          ],
        );
        const row = r.rows[0];
        if (!row) throw new NotFoundError("held delivery");
        await this.o.audit.record(tx, {
          action: `notify.delivery.${decision}`,
          resourceType: "delivery",
          resourceId: deliveryId,
          before: { state: "held" },
          after: { state: row.state, decided_by: ctx.principal.id },
        });
        return row;
      },
      { action: `notify.delivery.${decision}` },
    );
    return decision === "resend" ? this.deliver(ctx, d.id) : "failed";
  }

  /**
   * Dispatcher (worker): deliver due queued rows and send due digests, across tenants. Reads ids as
   * the service reader SVC_NOTIFY_DISPATCH (queue columns only, each read ledgered per tenant,
   * PL3-D-21); each delivery runs in its own tenant's context. `channels` and `refPrefixes` leave
   * the other due rows, digest entries included, to another dispatcher (Finbyx PR-FBX-1005 (a)).
   */
  async dispatchDue(
    o: number | DispatchDueOptions = {},
  ): Promise<{ delivered: number; digests: number }> {
    const { limit = 200, channels, refPrefixes } = typeof o === "number" ? { limit: o } : o;
    // First, so that a delivery that stops this run never keeps a secret past its day.
    await this.forgetExpired(limit);
    const due = await this.dispatcher.read<{
      id: string;
      tenant_id: string;
      state: DeliveryState;
      recipient_ref: string;
      channel: NotifyChannel;
    }>(
      "notify.delivery",
      `select id, tenant_id, state, recipient_ref, channel from notify.delivery
        where state in ('queued', 'digested') and send_after <= now()
          and ($2::text[] is null or channel = any($2::text[]))
          and ($3::text[] is null
               or exists (select 1 from unnest($3::text[]) p where starts_with(recipient_ref, p)))
        order by send_after limit $1`,
      [limit, channels ?? null, refPrefixes ?? null],
    );
    let delivered = 0;
    const digests = new Map<
      string,
      { tenantId: string; ref: string; channel: NotifyChannel; ids: string[] }
    >();
    for (const r of due) {
      if (r.state === "queued") {
        if (await this.deliver(serviceContext(r.tenant_id), r.id)) delivered += 1;
        continue;
      }
      const k = `${r.tenant_id}|${r.recipient_ref}|${r.channel}`;
      const g = digests.get(k) ?? {
        tenantId: r.tenant_id,
        ref: r.recipient_ref,
        channel: r.channel,
        ids: [],
      };
      g.ids.push(r.id);
      digests.set(k, g);
    }
    for (const g of digests.values()) await this.sendDigest(g);
    return { delivered, digests: digests.size };
  }

  /**
   * Secrets that ran out: removed, and a letter that still waited or was held ends. One whose letter
   * was settled without it (by a worker of an older version) is removed too.
   */
  private async forgetExpired(limit: number): Promise<void> {
    const old = await this.dispatcher.read<{ tenant_id: string; delivery_id: string }>(
      "notify.waiting_secret",
      `select tenant_id, delivery_id from notify.waiting_secret
        where expires_at <= $2 order by expires_at limit $1`,
      [limit, this.now()],
    );
    for (const { tenant_id, delivery_id } of old) {
      const ctx = serviceContext(tenant_id);
      const d = await this.o.kernel.read(
        ctx,
        async (tx) =>
          (
            await tx.query<DeliveryRow>(
              // One that a worker has right now is that worker's to settle.
              `select * from notify.delivery where id = $1
                 and (state not in ('queued', 'held') or claimed_until is null or claimed_until <= now())`,
              [delivery_id],
            )
          ).rows[0],
      );
      if (!d) continue;
      if (d.state === "queued" || d.state === "held") {
        await this.settle(ctx, d, "failed", { error: "secret_expired" });
        continue;
      }
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query("delete from notify.waiting_secret where delivery_id = $1", [delivery_id]);
          await this.o.audit.record(tx, {
            action: "notify.secret.forget",
            resourceType: "delivery",
            resourceId: delivery_id,
            after: { state: d.state },
          });
        },
        { action: "notify.secret.forget" },
      );
    }
  }

  /** One digest message per recipient and channel (IPB-07-25), then the entries are marked sent. */
  private async sendDigest(g: {
    tenantId: string;
    ref: string;
    channel: NotifyChannel;
    ids: string[];
  }): Promise<void> {
    const ctx = serviceContext(g.tenantId);
    const day = this.now().toISOString().slice(0, 10);
    const waiting = "from notify.delivery where id = any($1::text[]) and state = 'digested'";
    const left = await this.o.kernel.read(
      ctx,
      async (tx) => (await tx.query(`select 1 ${waiting} limit 1`, [g.ids])).rowCount,
    );
    if (!left) return;
    const res = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // Only the entries no other worker is sending: each is in one digest (PR-OH-22 (4)).
        const ids = (
          await tx.query<{ id: string }>(
            `select id ${waiting} order by send_after, id for update skip locked`,
            [g.ids],
          )
        ).rows.map((r) => r.id);
        if (!ids.length) {
          await this.o.audit.record(tx, {
            action: "notify.digest.send",
            resourceType: "notification",
            resourceId: "none",
            after: { entries: 0, channel: g.channel },
          });
          return null;
        }
        const n = await this.write(
          tx,
          {
            class: "digest.daily",
            to: [{ ref: g.ref }],
            vars: { count: ids.length },
            deepLink: "/inbox",
            idempotencyKey: `digest:${g.ref}:${g.channel}:${day}:${ids.length}:${ids[0]}`,
          },
          {
            req: {} as NotificationRequest,
            cls: this.o.catalogue.get("digest.daily"),
            plan: [{ ref: g.ref, channel: g.channel, state: "queued", sendAfter: this.now() }],
          },
        );
        // In a sandbox tenant the digest itself is `sandboxed` when delivered; so are its entries.
        const sandboxed = sandboxes(tx.ctx, g.channel);
        await tx.query(
          `update notify.delivery set state = $2, digest_notification_id = $3, updated_at = now()
            where id = any($1::text[]) and state = 'digested'`,
          [ids, sandboxed ? "sandboxed" : "sent", n.result.notificationId],
        );
        await this.o.audit.record(tx, {
          action: "notify.digest.send",
          resourceType: "notification",
          resourceId: n.result.notificationId,
          after: { entries: ids.length, channel: g.channel, ...(sandboxed ? { sandboxed } : {}) },
        });
        if (!sandboxed)
          await this.emit(tx, "NotificationDigestSent", {
            user_id: g.ref,
            channel: g.channel,
            entry_count: ids.length,
            digest_date: day,
          });
        return n;
      },
      { action: "notify.digest.send" },
    );
    for (const id of res?.due ?? []) await this.deliver(ctx, id);
  }

  // -------------------------------------------------------------------------------- preferences

  async setPreferences(ctx: KernelContext, userId: string, prefs: ChannelMatrix): Promise<void> {
    const org = (await this.setting(ctx, "ntf.org.routing", isRecord)) ?? {};
    const off = new Set<NotifyChannel>();
    for (const c of NOTIFY_CHANNELS) if (await this.killed(c)) off.add(c);
    assertPreferences(this.o.catalogue.all(), prefs, org, off);
    if (!this.o.settings?.set)
      throw new Error("NotifyService needs settings.set to store preferences");
    await this.o.settings.set(ctx, "ntf.user.channels", { tier: "USER", scopeId: userId }, prefs);
  }

  // -------------------------------------------------------------------------------- suppression

  /** Add a suppression entry; platform scope only for address facts (bounce, complaint, invalid). */
  async suppress(ctx: KernelContext, e: SuppressionInput): Promise<void> {
    if (e.scope === "platform" && !PLATFORM_REASONS.has(e.reason))
      throw new IpbError("IPB-UX-011", {
        detail: "only hard bounces, complaints and invalid addresses are platform-wide",
      });
    const kind: AddressKind = e.channel === "email" ? "email" : "phone";
    const hashes = e.channel === "push" ? [sha256Hex(e.address)] : this.hashesOf(kind, e.address);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const id = newId("sup");
        const r = await tx.query(
          `insert into notify.suppression (id, tenant_id, channel, address_hash, reason, class_scope, source)
           select $1, $2, $3, $4, $5, $6, $7
            where not exists (select 1 from notify.suppression s where s.tenant_id = $2
              and s.channel = $3 and s.address_hash = any($8::text[]) and s.class_scope = $6
              and s.lifted_at is null)
           on conflict do nothing returning id`,
          [
            id,
            e.scope === "platform" ? "tnt_platform" : ctx.tenantId,
            e.channel,
            hashes[0],
            e.reason,
            e.classScope,
            e.source.slice(0, 80),
            hashes,
          ],
        );
        await this.o.audit.record(tx, {
          action: "notify.suppression.add",
          resourceType: "suppression",
          resourceId: r.rowCount ? id : "existing",
          after: {
            channel: e.channel,
            reason: e.reason,
            scope: e.scope,
            class_scope: e.classScope,
          },
        });
      },
      { action: "notify.suppression.add" },
    );
  }

  /**
   * Lifting a suppression re-enables sending to someone who bounced, complained or opted out, so it
   * is an R2 maker-checker request (A-08). Register the executor once with `registerApprovals`.
   */
  async requestLift(
    ctx: KernelContext,
    approvals: ApprovalGateway,
    suppressionId: string,
  ): Promise<{ approvalId: string }> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ id: string; channel: string; reason: string }>(
          "select id, channel, reason from notify.suppression where id = $1 and lifted_at is null",
          [suppressionId],
        );
        const row = r.rows[0];
        if (!row) throw new NotFoundError("suppression entry");
        const { id } = await approvals.request(tx, {
          action: SUPPRESSION_LIFT_ACTION,
          riskClass: "R2",
          payload: { suppressionId },
          summary: `Lift ${row.reason} suppression on ${row.channel}`,
        });
        return { approvalId: id };
      },
      { action: "notify.suppression.lift_request" },
    );
  }

  /** The executor for `notify.suppression.lift`; platform entries need a platform context (RLS). */
  registerApprovals(engine: {
    register(
      action: string,
      p: {
        execute: (
          tx: Tx,
          payload: Record<string, unknown>,
          request: { id: string },
        ) => Promise<void>;
      },
    ): unknown;
  }): void {
    engine.register(SUPPRESSION_LIFT_ACTION, {
      execute: async (tx, payload, request) => {
        const r = await tx.query(
          "update notify.suppression set lifted_at = now(), lift_approval_id = $2 where id = $1 and lifted_at is null",
          [String(payload.suppressionId), request.id],
        );
        if (!r.rowCount) throw new NotFoundError("suppression entry");
        await this.o.audit.record(tx, {
          action: "notify.suppression.lift",
          resourceType: "suppression",
          resourceId: String(payload.suppressionId),
          after: { approval_id: request.id },
        });
      },
    });
  }

  private async suppressed(
    ctx: KernelContext,
    channel: NotifyChannel,
    hashes: string[],
    cls: NotificationClass,
  ): Promise<boolean> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query(
        `select 1 from notify.suppression where channel = $1 and address_hash = any($2) and lifted_at is null
           and (class_scope = 'all' or $3) limit 1`,
        [channel, hashes, cls.category === "marketing"],
      );
      return (r.rowCount ?? 0) > 0;
    });
  }

  /** Every hash an address may be stored under: the writing key's first, then the other keys'. */
  private hashesOf(kind: AddressKind, address: string): string[] {
    return [this.o.consentKey, ...(this.o.otherConsentKeys ?? [])].map((k) =>
      addressHash(k, kind, address),
    );
  }

  /**
   * After a change of the group's key (PR-OH-49, guide §7ol): give the blocks and the answers of the
   * addresses you still hold the hash of the writing key. Run it for each tenant with its own
   * addresses, and once in a platform context with all of them for the blocks that hold everywhere.
   * It may run again. What belongs to an address that nobody holds any more keeps its old hash, so
   * the old key stays in `otherConsentKeys` for as long as those refusals must count.
   */
  async moveToConsentKey(
    ctx: KernelContext,
    addresses: readonly { channel: "email" | "sms" | "whatsapp"; address: string }[],
  ): Promise<{ blocks: number; answers: number }> {
    if (addresses.length > 1000) throw new RangeError("at most 1,000 addresses in one call");
    // The same address on SMS and WhatsApp has one hash: its answers are moved once.
    const pairs = addresses.flatMap((a) => {
      const [now, ...old] = this.hashesOf(KIND[a.channel], a.address);
      return old.map((was) => ({ channel: a.channel, now: now!, was }));
    });
    if (pairs.length === 0) return { blocks: 0, answers: 0 };
    const cols = [pairs.map((p) => p.channel), pairs.map((p) => p.was), pairs.map((p) => p.now)];
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const blocks = await tx.query(
          `update notify.suppression s set address_hash = m.now
             from (select distinct on (tenant_id, x.channel, class_scope, x.now) o.id, x.now
                     from unnest($1::text[], $2::text[], $3::text[]) as x(channel, was, now)
                     join notify.suppression o on o.channel = x.channel and o.address_hash = x.was
                    where o.lifted_at is null and o.tenant_id = $4
                      and not exists (select 1 from notify.suppression n
                        where n.tenant_id = o.tenant_id and n.channel = o.channel
                          and n.address_hash = x.now and n.class_scope = o.class_scope
                          and n.lifted_at is null)
                    order by tenant_id, x.channel, class_scope, x.now, o.created_at) m
            where s.id = m.id`,
          [...cols, ctx.scope === "platform" ? "tnt_platform" : ctx.tenantId],
        );
        // The later answer counts, whichever key it was written with; its day stays.
        const answers = await tx.query(
          `insert into notify.marketing_consent as c (tenant_id, principal_hash, purpose, brand_pack_id,
              state, consentref, notice_version, updated_at)
           select distinct on (o.purpose, o.brand_pack_id, x.now) o.tenant_id, x.now, o.purpose,
              o.brand_pack_id, o.state, o.consentref, o.notice_version, o.updated_at
             from unnest($1::text[], $2::text[]) as x(was, now)
             join notify.marketing_consent o on o.principal_hash = x.was
            where o.tenant_id = $3
            order by o.purpose, o.brand_pack_id, x.now, o.updated_at desc
           on conflict (tenant_id, principal_hash, purpose, brand_pack_id) do update
             set state = excluded.state, consentref = excluded.consentref,
                 notice_version = excluded.notice_version, updated_at = excluded.updated_at
             where excluded.updated_at > c.updated_at`,
          [cols[1], cols[2], ctx.tenantId],
        );
        const n = { blocks: blocks.rowCount ?? 0, answers: answers.rowCount ?? 0 };
        await this.o.audit.record(tx, {
          action: "notify.consent_key.move",
          resourceType: "consent_key",
          resourceId: this.o.consentKey.id,
          after: { addresses: addresses.length, ...n },
        });
        return n;
      },
      { action: "notify.consent_key.move" },
    );
  }

  // -------------------------------------------------------------------------------- consent

  /** Record marketing consent for an address and purpose (before the CONSENT port, Ecosystem §6.39). */
  async setMarketingConsent(
    ctx: KernelContext,
    c: {
      channel: "email" | "sms" | "whatsapp";
      address: string;
      purpose: string;
      state: "GRANTED" | "WITHDRAWN";
      brandPackId?: string;
      consentref?: string;
      noticeVersion?: string;
    },
  ): Promise<void> {
    const hash = addressHash(this.o.consentKey, KIND[c.channel], c.address);
    await this.o.kernel.mutate(ctx, (tx) => this.writeConsent(tx, hash, c), {
      action: "notify.consent.set",
    });
  }

  private async writeConsent(
    tx: Tx,
    hash: string,
    c: {
      purpose: string;
      state: "GRANTED" | "WITHDRAWN";
      brandPackId?: string;
      consentref?: string;
      noticeVersion?: string;
    },
  ): Promise<void> {
    await tx.query(
      `insert into notify.marketing_consent (tenant_id, principal_hash, purpose, brand_pack_id, state, consentref, notice_version)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (tenant_id, principal_hash, purpose, brand_pack_id) do update
         set state = excluded.state, consentref = excluded.consentref, notice_version = excluded.notice_version, updated_at = now()`,
      [
        tx.ctx.tenantId,
        hash,
        c.purpose,
        c.brandPackId ?? "",
        c.state,
        c.consentref ?? null,
        c.noticeVersion ?? null,
      ],
    );
    await this.o.audit.record(tx, {
      action: "notify.consent.set",
      resourceType: "marketing_consent",
      resourceId: `${c.purpose}:${hash.slice(0, 12)}`,
      after: { purpose: c.purpose, state: c.state },
    });
  }

  private async consented(
    ctx: KernelContext,
    hashes: string[],
    cls: NotificationClass,
  ): Promise<boolean> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ state: string }>(
        `select state from notify.marketing_consent where principal_hash = any($1) and purpose = $2
          order by updated_at desc limit 1`,
        [hashes, cls.marketing_purpose],
      );
      return r.rows[0]?.state === "GRANTED";
    });
  }

  /** A random one-time unsubscribe token for a recipient and purpose (PL3-D-06); only its hash is kept. */
  async issueUnsubscribeToken(
    ctx: KernelContext,
    t: {
      recipientRef: string;
      channel: "email" | "sms" | "whatsapp";
      purpose: string;
      brandPackId?: string;
    },
  ): Promise<string> {
    const token = toBase64Url(randomBytes(32));
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `insert into notify.unsubscribe_token (token_hash, tenant_id, recipient_ref, channel, purpose, brand_pack_id, expires_at)
           values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7))`,
          [
            sha256Hex(token),
            ctx.tenantId,
            t.recipientRef,
            t.channel,
            t.purpose,
            t.brandPackId ?? "",
            UNSUBSCRIBE_TTL_DAYS,
          ],
        );
        await this.o.audit.record(tx, {
          action: "notify.unsubscribe.issue",
          resourceType: "unsubscribe_token",
          resourceId: sha256Hex(token).slice(0, 16),
        });
      },
      { action: "notify.unsubscribe.issue" },
    );
    return token;
  }

  /** One-click unsubscribe (RFC 8058): withdraws marketing consent; the token works once. */
  async unsubscribe(token: string): Promise<void> {
    const h = sha256Hex(token);
    const row = (
      await this.unsubscribeReader.read<{
        tenant_id: string;
        recipient_ref: string;
        channel: "email" | "sms" | "whatsapp";
        purpose: string;
        brand_pack_id: string;
      }>(
        "notify.unsubscribe_token",
        `select tenant_id, recipient_ref, channel, purpose, brand_pack_id from notify.unsubscribe_token
          where token_hash = $1 and used_at is null and revoked_at is null and expires_at > now()`,
        [h],
      )
    )[0];
    if (!row) throw new NotFoundError("unsubscribe token");
    const ctx = serviceContext(row.tenant_id);
    const c = await this.contact(row.tenant_id, row.recipient_ref, row.channel);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          "update notify.unsubscribe_token set used_at = now() where token_hash = $1 and used_at is null",
          [h],
        );
        if (!r.rowCount) throw new NotFoundError("unsubscribe token");
        if (c) {
          const keyed = addressHash(this.o.consentKey, KIND[row.channel], c.address);
          await this.writeConsent(tx, keyed, {
            purpose: row.purpose,
            state: "WITHDRAWN",
            brandPackId: row.brand_pack_id,
          });
          await this.o.onConsentChanged?.(tx, {
            consent_id: newId("cns"),
            // With the group consent key (PR-018, R1-D-702): every product has the same one.
            principal_hash: keyed,
            purpose: row.purpose,
            state: "WITHDRAWN",
            channel:
              row.channel === "email"
                ? "EMAIL_LINK"
                : row.channel === "sms"
                  ? "SMS_STOP"
                  : "WHATSAPP_STOP",
            brand_pack_id: row.brand_pack_id || null,
            notice_version: "unsubscribe",
            occurred_at: new Date().toISOString(),
          });
        }
        await this.o.audit.record(tx, {
          action: "notify.unsubscribe.use",
          resourceType: "unsubscribe_token",
          resourceId: h.slice(0, 16),
        });
      },
      { action: "notify.unsubscribe.use" },
    );
  }

  // -------------------------------------------------------------------------------- delivery reports

  /** EMAIL events (verified by the adapter): delivery state; bounces and complaints suppress platform-wide. */
  async handleEmailEvents(
    ctx: KernelContext,
    adapter: string,
    events: readonly EmailEvent[],
  ): Promise<void> {
    for (const e of events) {
      const state: DeliveryState | null =
        e.type === "delivered"
          ? "delivered"
          : e.type === "bounced" || e.type === "rejected" || e.type === "complained"
            ? "failed"
            : null;
      if (state) await this.report(ctx, "email", adapter, e.messageId, state, e.type);
      if ((e.type === "bounced" || e.type === "complained") && e.recipient)
        await this.suppress(ctx, {
          channel: "email",
          address: e.recipient,
          reason: e.type === "bounced" ? "hard_bounce" : "complaint",
          scope: "platform",
          classScope: "all",
          source: `${adapter}:webhook`,
        });
    }
  }

  async handleSmsReports(
    ctx: KernelContext,
    adapter: string,
    reports: readonly SmsDeliveryReport[],
  ): Promise<void> {
    for (const r of reports)
      await this.report(
        ctx,
        "sms",
        adapter,
        r.messageId,
        r.status === "delivered" ? "delivered" : "failed",
        r.status,
      );
  }

  async handleWhatsappEvents(
    ctx: KernelContext,
    adapter: string,
    events: readonly WhatsappEvent[],
  ): Promise<void> {
    for (const e of events) {
      if (!e.messageId) continue;
      if (e.type === "delivered" || e.type === "read")
        await this.report(ctx, "whatsapp", adapter, e.messageId, "delivered", e.type);
      else if (e.type === "failed")
        await this.report(ctx, "whatsapp", adapter, e.messageId, "failed", e.type);
    }
  }

  /**
   * Vendor delivery reports carry no tenant (PR-LDC-15; R1-D-69). The dispatcher's service reader
   * (SVC_NOTIFY_DISPATCH, ledgered per tenant) finds the tenant of each `(channel, adapter,
   * vendor_ref)`; each tenant's reports are then applied in that tenant's context. A reference
   * no delivery carries, or one found in two tenants, is dropped and counted.
   */
  async routeEmailEvents(adapter: string, events: readonly EmailEvent[]): Promise<RoutedReports> {
    return this.route(
      "email",
      adapter,
      events,
      (e) => e.messageId,
      (ctx, part) => this.handleEmailEvents(ctx, adapter, part),
    );
  }

  async routeSmsReports(
    adapter: string,
    reports: readonly SmsDeliveryReport[],
  ): Promise<RoutedReports> {
    return this.route(
      "sms",
      adapter,
      reports,
      (r) => r.messageId,
      (ctx, part) => this.handleSmsReports(ctx, adapter, part),
    );
  }

  async routeWhatsappEvents(
    adapter: string,
    events: readonly WhatsappEvent[],
  ): Promise<RoutedReports> {
    return this.route(
      "whatsapp",
      adapter,
      events,
      (e) => e.messageId,
      (ctx, part) => this.handleWhatsappEvents(ctx, adapter, part),
    );
  }

  private async route<T>(
    channel: NotifyChannel,
    adapter: string,
    items: readonly T[],
    refOf: (t: T) => string | undefined,
    apply: (ctx: KernelContext, part: T[]) => Promise<void>,
  ): Promise<RoutedReports> {
    const out: RoutedReports = { routed: 0, unknown: 0, ambiguous: 0 };
    const refs = [...new Set(items.map(refOf).filter((r): r is string => !!r))];
    const owners = new Map<string, Set<string>>();
    if (refs.length) {
      const rows = await this.dispatcher.read<{ tenant_id: string; vendor_ref: string }>(
        "notify.delivery",
        `select distinct tenant_id, vendor_ref from notify.delivery
          where channel = $1 and adapter = $2 and vendor_ref = any($3::text[])`,
        [channel, adapter, refs],
      );
      for (const r of rows) {
        const set = owners.get(r.vendor_ref) ?? new Set<string>();
        set.add(r.tenant_id);
        owners.set(r.vendor_ref, set);
      }
    }
    const byTenant = new Map<string, T[]>();
    for (const item of items) {
      const ref = refOf(item);
      const set = ref ? owners.get(ref) : undefined;
      if (!set) {
        out.unknown += 1;
        continue;
      }
      if (set.size > 1) {
        out.ambiguous += 1;
        continue;
      }
      const tenant = [...set][0] as string;
      byTenant.set(tenant, [...(byTenant.get(tenant) ?? []), item]);
      out.routed += 1;
    }
    for (const [tenant, part] of byTenant) await apply(serviceContext(tenant), part);
    return out;
  }

  private async report(
    ctx: KernelContext,
    channel: NotifyChannel,
    adapter: string,
    vendorRef: string,
    state: DeliveryState,
    vendorType: string,
  ): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ id: string }>(
          `update notify.delivery set state = $4, updated_at = now(),
                  last_error_code = case when $4 = 'failed' then $5 else last_error_code end
            where channel = $1 and adapter = $2 and vendor_ref = $3 and state in ('sent', 'delivered', 'held') returning id`,
          [channel, adapter, vendorRef, state, `vendor_${vendorType}`],
        );
        for (const row of r.rows)
          await this.o.audit.record(tx, {
            action: `notify.delivery.report_${state}`,
            resourceType: "delivery",
            resourceId: row.id,
            after: { state, vendor_type: vendorType },
          });
      },
      { action: "notify.delivery.report" },
    );
  }

  // -------------------------------------------------------------------------------- inbound replies

  /**
   * The reply address of one email delivery (PR-LDC-50), or none when the notification asks for no
   * reply or the tenant has replies off or no reply domain. A new token per send attempt; its
   * SHA-256, the thread, the recipient and the address hash (C-23) are stored and ledgered. A mint
   * that fails throws, so the delivery fails closed rather than going out without its reply address.
   * Settings that cannot be read count as replies off: nobody can answer by mail, but the message,
   * which may be one that must arrive, still goes out.
   */
  private async replyTo(
    ctx: KernelContext,
    d: DeliveryRow,
    n: NotificationRow,
    address: string,
  ): Promise<string | undefined> {
    if (!n.reply_thread_ref) return undefined;
    const reply = async <T>(key: string, is: (v: unknown) => v is T) =>
      this.settingOr(ctx, `ntf.reply.${key}`, is, UNREADABLE);
    if ((await reply("enabled", isBool)) !== true) return undefined;
    const at = await reply("domain", isText);
    const set = await reply("token_days", isNumber);
    if (at === UNREADABLE || set === UNREADABLE) return undefined;
    const domain = at?.trim().toLowerCase() ?? "";
    if (!REPLY_DOMAIN.test(domain)) return undefined;
    const days = Math.min(Math.max(Math.trunc(set ?? 30), 1), 90);
    const { token, hash } = mintReplyToken();
    const expires = new Date(this.now().getTime() + days * 86_400_000);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `insert into notify.reply_token (token_hash, tenant_id, thread_ref, recipient_ref, address_hash, delivery_id, expires_at, max_uses)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            hash,
            tx.ctx.tenantId,
            n.reply_thread_ref,
            d.recipient_ref,
            addressHash(this.o.consentKey, "email", address),
            d.id,
            expires,
            REPLY_TOKEN_MAX_USES,
          ],
        );
        await this.o.audit.record(tx, {
          action: "notify.reply_token.create",
          resourceType: "reply_token",
          resourceId: hash.slice(0, 16),
          after: {
            thread_ref: n.reply_thread_ref,
            delivery_id: d.id,
            expires_at: expires.toISOString(),
          },
        });
      },
      { action: "notify.reply_token.create" },
    );
    return replyAddress(token, domain);
  }

  /**
   * Inbound replies (PR-LDC-50): the messages an EMAIL adapter's `verifyInbound` returned (the
   * product's inbound webhook route calls it, as for delivery events). Each is accepted or dropped
   * at the first rule it fails (plan §4); a redelivery of an accepted message consumes nothing.
   * A message that could not be judged (a setting, the database) does not keep the others waiting:
   * they are all taken first, then the first fault is thrown, so that the sender delivers again.
   */
  async receiveReplies(messages: readonly InboundEmail[]): Promise<ReceiveRepliesResult> {
    const out: ReceiveRepliesResult = { accepted: [], duplicate: 0, dropped: {} };
    const faults: unknown[] = [];
    for (const m of messages) {
      const r = await this.receiveOne(m).catch((e: unknown) => {
        faults.push(e);
        return null;
      });
      if (!r) continue;
      if (r.kind === "accepted") out.accepted.push(r.id);
      else if (r.kind === "duplicate") out.duplicate += 1;
      else {
        out.dropped[r.reason] = (out.dropped[r.reason] ?? 0) + 1;
        this.o.replies?.onDrop?.(r.reason);
        if (r.tenantId) await this.recordDrop(r.tenantId, r.reason, r.senderHash ?? "none");
      }
    }
    if (faults.length) throw faults[0];
    return out;
  }

  private async receiveOne(
    m: InboundEmail,
  ): Promise<
    | { kind: "accepted"; id: string }
    | { kind: "duplicate" }
    | { kind: "dropped"; reason: InboundDropReason; tenantId?: string; senderHash?: string }
  > {
    const drop = (reason: InboundDropReason, tenantId?: string, senderHash?: string) => ({
      kind: "dropped" as const,
      reason,
      ...(tenantId ? { tenantId } : {}),
      ...(senderHash ? { senderHash } : {}),
    });
    // 1. The token: one reply recipient, found by its hash, in a tenant with replies on for that domain.
    const rcpt = replyRecipient(m.recipients);
    if ("drop" in rcpt) return drop(rcpt.drop);
    const hash = sha256Hex(rcpt.token);
    const owners = await this.replyReader.read<{ tenant_id: string }>(
      "notify.reply_token",
      "select tenant_id from notify.reply_token where token_hash = $1",
      [hash],
    );
    const tenantId = owners[0]?.tenant_id;
    if (!tenantId || owners.length !== 1) return drop("unknown_token");
    const ctx = serviceContext(tenantId);
    if ((await this.setting(ctx, "ntf.reply.enabled", isBool)) !== true)
      return drop("off", tenantId);
    const domain =
      (await this.setting(ctx, "ntf.reply.domain", isText))?.trim().toLowerCase() ?? "";
    if (domain === "" || domain !== rcpt.domain) return drop("domain", tenantId);
    const token = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<{
            thread_ref: string;
            recipient_ref: string;
            address_hash: string;
            expires_at: Date;
            uses: number;
            max_uses: number;
          }>(
            `select thread_ref, recipient_ref, address_hash, expires_at, uses, max_uses
             from notify.reply_token where token_hash = $1`,
            [hash],
          )
        ).rows[0],
    );
    if (!token) return drop("unknown_token");
    if (new Date(token.expires_at).getTime() <= this.now().getTime())
      return drop("expired", tenantId);
    if (token.uses >= token.max_uses) return drop("used_up", tenantId);
    // A redelivery of a reply already accepted is answered before anything is parsed or stored.
    if (await this.replyExists(ctx, m)) return { kind: "duplicate" };
    // 2. Size and shape.
    const parsed = await parseInbound(m.raw);
    if ("drop" in parsed) return drop(parsed.drop, tenantId);
    // 3. The sender is the token's recipient, alone in From.
    const from = singleFrom(parsed.email);
    if (!from) return drop("sender", tenantId);
    const senderHashes = this.hashesOf("email", from);
    const senderHash = senderHashes[0]!;
    if (!senderHashes.includes(token.address_hash)) return drop("sender", tenantId, senderHash);
    // 4. The receiving adapter's verdict, never a header of the message.
    if (!senderAuthenticated(m, from)) return drop("auth", tenantId, senderHash);
    // 5. Attachments.
    const files = parsed.email.attachments;
    if (files.length > INBOUND_MAIL_LIMITS.maxAttachments || (files.length > 0 && !this.o.replies))
      return drop("attachments", tenantId, senderHash);
    // 6. Text.
    const text = replyText(parsed.email);
    if (text === "" && files.length === 0) return drop("empty", tenantId, senderHash);
    const attachments: ReplyAttachment[] = [];
    for (const f of files)
      attachments.push(
        await keepAttachment(
          this.o.replies as NonNullable<NotifyServiceOptions["replies"]>,
          tenantId,
          newId("rpl").slice(4),
          "reply_attachment",
          f,
        ),
      );
    const id = newId("rpl");
    try {
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const used = await tx.query(
            `update notify.reply_token set uses = uses + 1
              where token_hash = $1 and uses < max_uses and expires_at > now()`,
            [hash],
          );
          if (!used.rowCount) throw new ReplyOutcome("used_up");
          const ins = await tx.query(
            `insert into notify.reply (id, tenant_id, token_hash, thread_ref, recipient_ref, sender_hash, adapter, vendor_message_id, text, attachments, received_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
             on conflict (tenant_id, adapter, vendor_message_id) do nothing`,
            [
              id,
              tx.ctx.tenantId,
              hash,
              token.thread_ref,
              token.recipient_ref,
              senderHash,
              m.adapter,
              m.vendorMessageId,
              text,
              JSON.stringify(attachments),
              m.receivedAt,
            ],
          );
          if (!ins.rowCount) throw new ReplyOutcome("duplicate");
          await this.o.audit.record(tx, {
            action: "notify.reply.accept",
            resourceType: "reply",
            resourceId: id,
            after: {
              thread_ref: token.thread_ref,
              recipient_ref: token.recipient_ref,
              token: hash.slice(0, 16),
              sender_hash: senderHash,
              adapter: m.adapter,
              attachments: attachments.map((a) => ({ sha256: a.sha256, state: a.state })),
            },
          });
          await this.emit(tx, "NotificationReplyReceived", {
            reply_id: id,
            thread_ref: token.thread_ref,
            recipient_ref: token.recipient_ref,
            attachments: attachments.length,
            received_at: new Date(m.receivedAt).toISOString(),
          });
        },
        { action: "notify.reply.accept" },
      );
    } catch (e) {
      if (!(e instanceof ReplyOutcome)) throw e;
      return e.outcome === "duplicate"
        ? { kind: "duplicate" }
        : drop(e.outcome, tenantId, senderHash);
    }
    return { kind: "accepted", id };
  }

  private async replyExists(ctx: KernelContext, m: InboundEmail): Promise<boolean> {
    return this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query(
            "select 1 from notify.reply where adapter = $1 and vendor_message_id = $2",
            [m.adapter, m.vendorMessageId],
          )
        ).rows.length > 0,
    );
  }

  /**
   * A drop in a known tenant: the first of the day per sender hash and reason is recorded with its
   * ledger entry; a repeat writes nothing (every mutation is ledgered, so repeats are counted only
   * in `receiveReplies`' result and `onDrop`).
   */
  private async recordDrop(tenantId: string, reason: InboundDropReason, senderHash: string) {
    const day = this.now().toISOString().slice(0, 10);
    try {
      await this.o.kernel.mutate(
        serviceContext(tenantId),
        async (tx) => {
          const r = await tx.query(
            `insert into notify.reply_drop_daily (tenant_id, day, sender_hash, reason) values ($1, $2, $3, $4)
             on conflict (tenant_id, day, sender_hash, reason) do nothing`,
            [tx.ctx.tenantId, day, senderHash, reason],
          );
          if (!r.rowCount) throw new ReplyOutcome(reason);
          await this.o.audit.record(tx, {
            action: "notify.reply.drop",
            resourceType: "reply_drop",
            resourceId: `${day}:${reason}`,
            after: { reason, sender_hash: senderHash, day },
          });
        },
        { action: "notify.reply.drop" },
      );
    } catch (e) {
      if (!(e instanceof ReplyOutcome)) throw e;
    }
  }

  /** An accepted reply in the caller's tenant (RLS), or null. */
  async getReply(ctx: KernelContext, id: string): Promise<InboundReply | null> {
    if (!/^rpl_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(id)) return null;
    const row = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<ReplyRow>(
            "select id, thread_ref, recipient_ref, text, attachments, received_at from notify.reply where id = $1",
            [id],
          )
        ).rows[0],
    );
    return row
      ? {
          id: row.id,
          threadRef: row.thread_ref,
          recipientRef: row.recipient_ref,
          text: row.text,
          attachments: row.attachments,
          receivedAt: new Date(row.received_at).toISOString(),
        }
      : null;
  }

  // -------------------------------------------------------------------------------- queries

  async deliveryStatus(ctx: KernelContext, notificationId: string): Promise<DeliveryRecord[]> {
    return this.o.kernel.read(ctx, async (tx) =>
      (
        await tx.query<DeliveryRow>(
          "select * from notify.delivery where notification_id = $1 order by created_at, id",
          [notificationId],
        )
      ).rows.map(toRecord),
    );
  }

  /**
   * A notification's delivery receipt (PR-UDF-052; R1-D-222): each recipient with every channel's
   * delivery record and whether any was `sent` or `delivered`. Null for an unknown notification.
   */
  async deliveryReceipt(
    ctx: KernelContext,
    notificationId: string,
  ): Promise<DeliveryReceipt | null> {
    return this.o.kernel.read(ctx, async (tx) => {
      const n = (
        await tx.query<{ id: string; class_id: string }>(
          "select id, class_id from notify.notification where id = $1",
          [notificationId],
        )
      ).rows[0];
      if (!n) return null;
      const ds = (
        await tx.query<DeliveryRow>(
          "select * from notify.delivery where notification_id = $1 order by created_at, id",
          [notificationId],
        )
      ).rows.map(toRecord);
      const by = new Map<string, DeliveryRecord[]>();
      for (const d of ds) by.set(d.recipient, [...(by.get(d.recipient) ?? []), d]);
      return {
        notificationId: n.id,
        classId: n.class_id,
        outcome: ds.length ? "targeted" : "no_recipients",
        // One entry per recipient, sorted by recipient (R1-D-234; see `recordStaff`).
        recipients: [...by]
          .sort(([a], [b]) => cmp(a, b))
          .map(([recipient, deliveries]) => ({
            recipient,
            reached: deliveries.some((d) => d.state === "sent" || d.state === "delivered"),
            deliveries,
          })),
      };
    });
  }

  /** The in-app list for the shell (PL5), newest first. */
  async inapp(
    ctx: KernelContext,
    userRef: string,
    limit = 50,
  ): Promise<
    Array<{ id: string; title: string; deepLink: string; createdAt: Date; readAt: Date | null }>
  > {
    return this.o.kernel.read(ctx, async (tx) =>
      (
        await tx.query<{
          id: string;
          title: string;
          deep_link: string;
          created_at: Date;
          read_at: Date | null;
        }>(
          "select id, title, deep_link, created_at, read_at from notify.inapp_message where user_ref = $1 order by created_at desc limit $2",
          [userRef, limit],
        )
      ).rows.map((r) => ({
        id: r.id,
        title: r.title,
        deepLink: r.deep_link,
        createdAt: r.created_at,
        readAt: r.read_at,
      })),
    );
  }

  /**
   * What one of the caller's own in-app digests carried (Finbyx PR-FBX-1005 (b)): each entry's title
   * and link, oldest first, at most 200. Empty for a message that is not a digest, for a digest sent
   * before notify/0010, and for another person's message.
   */
  async digestEntries(ctx: KernelContext, messageId: string): Promise<DigestEntry[]> {
    const me = ownInbox(ctx);
    if (typeof messageId !== "string" || !INAPP_ID.test(messageId))
      throw new RangeError("not an in-app message id");
    const rows = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<NotificationRow & { created_at: Date }>(
            `select n.id, n.class_id, n.deep_link, n.vars, n.locale, n.created_at
               from notify.inapp_message m
               join notify.delivery d
                 on d.tenant_id = m.tenant_id and d.digest_notification_id = m.notification_id
                and d.recipient_ref = m.user_ref and d.channel = 'inapp'
               join notify.notification n on n.id = d.notification_id
              where m.id = $1 and m.user_ref = $2
              order by n.created_at, n.id limit $3`,
            [messageId, me, DIGEST_ENTRIES_MAX],
          )
        ).rows,
    );
    return rows.map((n) => ({
      notificationId: n.id,
      classId: n.class_id,
      title: this.title(this.o.catalogue.get(n.class_id), "inapp", n),
      deepLink: n.deep_link,
      createdAt: n.created_at,
    }));
  }

  /** How many of the caller's in-app messages are unread (the bell's badge; R1-D-511). */
  async unreadCount(ctx: KernelContext): Promise<number> {
    const me = ownInbox(ctx);
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ n: string }>(
        "select count(*)::text as n from notify.inapp_message where user_ref = $1 and read_at is null",
        [me],
      );
      return Number(r.rows[0]?.n ?? 0);
    });
  }

  /**
   * Mark the caller's own in-app messages read (1 to 100 ids; another person's ids, or ids already
   * read, are left alone); ledgered. Returns how many changed.
   */
  async markRead(ctx: KernelContext, ids: readonly string[]): Promise<number> {
    const me = ownInbox(ctx);
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MARK_READ_MAX)
      throw new RangeError(`markRead takes 1 to ${MARK_READ_MAX} ids`);
    for (const id of ids)
      if (typeof id !== "string" || !INAPP_ID.test(id))
        throw new RangeError("not an in-app message id");
    return this.markReadWhere(ctx, me, [...new Set(ids)]);
  }

  /** Mark every unread in-app message of the caller read; ledgered. Returns how many changed. */
  async markAllRead(ctx: KernelContext): Promise<number> {
    return this.markReadWhere(ctx, ownInbox(ctx), null);
  }

  private async markReadWhere(
    ctx: KernelContext,
    me: string,
    ids: readonly string[] | null,
  ): Promise<number> {
    // Nothing to change writes nothing (the kernel ledgers every mutation it commits).
    const open = await this.o.kernel.read(ctx, async (tx) =>
      Number(
        (
          await tx.query<{ n: string }>(
            ids
              ? "select count(*)::text as n from notify.inapp_message where user_ref = $1 and read_at is null and id = any($2::text[])"
              : "select count(*)::text as n from notify.inapp_message where user_ref = $1 and read_at is null",
            ids ? [me, ids] : [me],
          )
        ).rows[0]?.n ?? 0,
      ),
    );
    if (open === 0) return 0;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ id: string }>(
          ids
            ? `update notify.inapp_message set read_at = now()
                where user_ref = $1 and read_at is null and id = any($2::text[]) returning id`
            : `update notify.inapp_message set read_at = now()
                where user_ref = $1 and read_at is null returning id`,
          ids ? [me, ids] : [me],
        );
        const n = r.rowCount ?? r.rows.length;
        // Recorded even when a concurrent call read them first, so the mutation is ledgered.
        await this.o.audit.record(tx, {
          action: "notify.inapp.read",
          resourceType: "inapp_message",
          resourceId: ids && n === 1 ? r.rows[0]!.id : me,
          after: { count: n, all: ids === null },
        });
        return n;
      },
      { action: "notify.inapp.read" },
    );
  }

  async preview(
    classId: string,
    locale: string,
    vars: Record<string, unknown>,
  ): Promise<RenderedChannels> {
    const cls = this.o.catalogue.get(classId);
    const n: NotificationRow = {
      id: "preview",
      class_id: classId,
      deep_link: cls.deep_link,
      vars: vars as NotificationRow["vars"],
      locale,
    };
    const channels: RenderedChannels["channels"] = {};
    for (const ch of cls.default_channels) {
      if (ch === "inapp" || ch === "push")
        channels[ch] = { title: this.title(cls, ch, n), body: cls.deep_link };
      else if (ch === "email" && cls.templates.email)
        channels.email = {
          subject: this.title(cls, "inapp", n),
          body: `template ${cls.templates.email.key}`,
        };
      else if (ch === "sms" && cls.templates.sms)
        channels.sms = { body: `DLT ${catalogueSms(cls.templates.sms, locale).id}` };
      else if (ch === "whatsapp" && cls.templates.whatsapp)
        channels.whatsapp = { body: `template ${cls.templates.whatsapp.name}` };
    }
    return { classId, channels };
  }

  /** SPF, DKIM and DMARC as the EMAIL adapter reports them for the brand's domain (IPB-04-28). */
  async verifySenderDomain(_brand: string, domain: string): Promise<DomainCheck> {
    const e = this.o.channels.email;
    if (!e) throw notConfigured("EMAIL");
    const r = await e.port.verifyDomain(domain);
    const has = (f: (x: { type: string; name: string; value: string }) => boolean) =>
      r.verified && r.dnsRecords.some(f);
    return {
      domain,
      spf: has((x) => /v=spf1/i.test(x.value)),
      dkim: has((x) => /domainkey/i.test(x.name)),
      dmarc: has((x) => /^_dmarc\./i.test(x.name)),
    };
  }

  // -------------------------------------------------------------------------------- helpers

  private async result(ctx: KernelContext, notificationId: string): Promise<SendResult> {
    const ds = await this.deliveryStatus(ctx, notificationId);
    return {
      notificationId,
      deliveries: ds.map((d) => ({
        recipient: d.recipient,
        channel: d.channel,
        state: d.state,
        deliveryId: d.deliveryId,
      })),
    };
  }

  private short(d: DeliveryRow): SendResult["deliveries"][number] {
    return { recipient: d.recipient_ref, channel: d.channel, state: d.state, deliveryId: d.id };
  }

  private async killed(channel: NotifyChannel): Promise<boolean> {
    return this.o.flags.isOn(`kill.msg.${channel}`);
  }

  /** The value, or undefined where nobody set one; one that cannot be read refuses. */
  private async setting<T>(
    ctx: KernelContext,
    key: string,
    is: (v: unknown) => v is T,
    scope?: { userId?: string },
  ): Promise<T | undefined> {
    return (await readSetting(this.o.settings, ctx, key, { is, scope })) ?? undefined;
  }

  /** As `setting`, with the strict side (or a harmless default) where it cannot be read. */
  private async settingOr<T, U>(
    ctx: KernelContext,
    key: string,
    is: (v: unknown) => v is T,
    unreadable: U,
    o: { used?: "strict" | "default"; scope?: { userId?: string } | undefined } = {},
  ): Promise<T | U | undefined> {
    return (
      (await readSettingOr(this.o.settings, ctx, key, {
        is,
        unreadable,
        used: o.used ?? "strict",
        scope: o.scope,
      })) ?? undefined
    );
  }

  private title(cls: NotificationClass, ch: "inapp" | "push", n: NotificationRow): string {
    const key = cls.templates[ch]?.title_key ?? cls.templates.inapp?.title_key ?? cls.id;
    const texts = this.o.messages?.[key];
    const text = (n.locale && texts?.[n.locale]) || texts?.en || key;
    return (
      text
        .replace(/\{([a-z][a-zA-Z0-9_]*)\}/g, (_, v: string) => String(n.vars?.[v] ?? ""))
        .slice(0, 120) || cls.id
    );
  }

  private async emit(
    tx: Tx,
    event: "NotificationHeld" | "NotificationDigestSent" | "NotificationReplyReceived",
    data: Record<string, unknown>,
  ): Promise<void> {
    if (!this.o.outbox) return;
    const envelope = internalEvent({
      product: this.o.product,
      event,
      tenantId: tx.ctx.tenantId,
      data,
      actorId: tx.ctx.principal.id,
      ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
    });
    await this.o.outbox.publish(tx, "notify", { envelope });
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Which door a notification came through: `send`/`enqueue`, or `notifyStaff` (R1-D-222). */
type Door = "send" | "staff";

/** Where a channel's template came from in a preview. */
export type TemplateSource = "tenant" | "catalogue";

/** One channel as delivery would hand it to the port, without the address (PR-LDC-27). */
export type ChannelPreview =
  | { channel: "email"; source: TemplateSource; message: Omit<EmailMessage, "to"> }
  | { channel: "sms"; source: TemplateSource; message: Omit<SmsMessage, "to"> }
  | { channel: "whatsapp"; source: TemplateSource; message: Omit<WhatsappTemplateMessage, "to"> };

/** "Ask the resolver", as opposed to a template given to a preview (which may be `undefined`). */
const RESOLVE: unique symbol = Symbol("resolve");
type Given = ResolvedTemplate | null | undefined | typeof RESOLVE;

/**
 * A resolver's answer for one channel (R1-D-69): `undefined` defers to the catalogue; `null` or a
 * template of another channel fails the delivery closed (IPB-04-28).
 */
/** Why a tenant's own template stops its delivery; the person who owns it is told. */
const TEMPLATE_REFUSALS: ReadonlySet<string> = new Set([
  "template_invalid",
  "template_missing",
  "template_variable_missing",
  "content_unsupported",
  "template_link_refused",
  "template_logo_refused",
]);
interface RefusedTemplate {
  classId: string;
  channel: "email" | "sms" | "whatsapp";
  reason: string;
  templateId?: string;
  ownerId?: string;
}

function checked<C extends "email" | "sms" | "whatsapp">(
  cls: NotificationClass,
  channel: C,
  t: ResolvedTemplate | null | undefined,
): Extract<ResolvedTemplate, { channel: C }> | undefined {
  if (t === undefined) return undefined;
  if (t === null || t.channel !== channel)
    throw new PortError("IPB-PORT-001", channel.toUpperCase(), {
      adapter: "notify",
      detail: `no ${channel} template for ${cls.id} in this tenant`,
      meta: { reason: "template_missing", definite: true },
    });
  return t as Extract<ResolvedTemplate, { channel: C }>;
}

const notConfigured = (port: string) =>
  new PortError("IPB-PORT-001", port, {
    adapter: "notify",
    detail: `NOTIFY has no ${port} channel configured`,
  });

/**
 * Positional values for a DLT or WhatsApp template (PR-UDF-025; R1-D-54). The stored `vars` went
 * through `jsonb`, which reorders keys (by length, then bytes), so their insertion order is lost.
 * The template's `vars` list names the order; without one, names sort naturally (`v2` before
 * `v10`). A named variable that is missing fails the delivery rather than sending the wrong text.
 */
export function positional(
  vars: Readonly<Record<string, unknown>>,
  order: readonly string[] | undefined,
  classId: string,
): unknown[] {
  if (!order) return naturalOrder(vars).map((k) => vars[k]);
  return order.map((k) => {
    if (!(k in vars))
      throw new IpbError("IPB-PORT-001", {
        detail: `notification ${classId} lacks the template variable ${k}`,
        meta: { reason: "template_variable_missing", definite: true },
      });
    return vars[k];
  });
}

/** The class's DLT template for a locale: its own entry, its language's, else the class's (PR-EQ-040). */
export function catalogueSms(
  sms: NonNullable<NotificationClass["templates"]["sms"]>,
  locale: string | null,
): { id: string; vars: readonly string[] | undefined } {
  const own = smsLocaleEntry(sms, locale);
  return { id: own?.dlt_template_id ?? sms.dlt_template_id, vars: own?.vars ?? sms.vars };
}

/**
 * An SMS's positional values, refused and never cut past DLT's limits (PR-UDF-088; R1-D-296): a
 * value over `SMS_VAR_MAX_LENGTH` characters or more than `SMS_MAX_VARS` variables is `IPB-NTF-008`.
 * The problem names the class, the variable and the lengths, never the value (it may be personal).
 * A cut value would change what a borrower is told (for example the grievance officer's details
 * that RBC para 100AA requires in recovery communications).
 */
export function smsVars(
  vars: Readonly<Record<string, unknown>>,
  order: readonly string[] | undefined,
  classId: string,
): string[] {
  const names = order ?? naturalOrder(vars);
  const values = positional(vars, order, classId).map((v) => String(v));
  if (values.length > SMS_MAX_VARS)
    throw new IpbError("IPB-NTF-008", {
      detail: `notification ${classId} has ${values.length} SMS variables; DLT allows ${SMS_MAX_VARS}`,
      meta: {
        reason: "sms_too_many_vars",
        class: classId,
        count: values.length,
        max: SMS_MAX_VARS,
        definite: true,
      },
    });
  values.forEach((v, i) => {
    if (v.length > SMS_VAR_MAX_LENGTH)
      throw new IpbError("IPB-NTF-008", {
        detail: `notification ${classId}: SMS variable ${names[i]} is ${v.length} characters; DLT allows ${SMS_VAR_MAX_LENGTH}`,
        meta: {
          reason: "sms_var_too_long",
          class: classId,
          variable: names[i],
          position: i + 1,
          length: v.length,
          max: SMS_VAR_MAX_LENGTH,
          definite: true,
        },
      });
  });
  return values;
}

/** DLT's SMS limits, from `@infrabyx/contracts/ports` (PR-UDF-088). */
export { SMS_MAX_VARS, SMS_VAR_MAX_LENGTH };

const naturalOrder = (vars: Readonly<Record<string, unknown>>): string[] =>
  Object.keys(vars).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

/**
 * The tags NOTIFY puts on every email: the class, under a name outside the adapters' reserved
 * `ipb_` prefix, with every character other than `[A-Za-z0-9_-]` replaced by `-`, which SES
 * requires of tag names and values (the `ipb_class` tag with a dotted class id was refused).
 */
export function emailTags(classId: string): Record<string, string> {
  return { notify_class: classId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 256) };
}

/** Code-point order, independent of the database collation and of id generation order. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Recipient refs in a stable order (R1-D-234). */
function byRecipient(refs: readonly string[]): string[] {
  return [...refs].sort(cmp);
}

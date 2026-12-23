// Customer sign-in codes through NOTIFY (OWNER-QUESTIONS #84 (b), R1-D-19): the
// `CustomerOtpSender` the IDENTITY customer adapters call. Each code goes out at once through
// `NotifyService.sendOneTimeCode` on the product's security class for the channel; the code and the
// address are never stored. A delivery that is not sent (killed channel, suppressed address, vendor
// failure, a sandbox tenant's `sandboxed` delivery, R1-D-87) is refused with IPB-NTF-004 (kill switch) or IPB-NTF-003, so the customer sees that no code is on its way.
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type {
  CustomerOtpChannel,
  CustomerOtpPurpose,
  CustomerOtpSender,
} from "@infrabyx/contracts/ports";
import type { NotifyService } from "./service.js";

export function notifyOtpSender(o: {
  notify: Pick<NotifyService, "sendOneTimeCode"> &
    Partial<Pick<NotifyService, "sendSecurityNotice">>;
  /** The product's security class per channel, e.g. `{ sms: "security.sign_in_code" }`. */
  classes: Partial<Record<CustomerOtpChannel, string>>;
  /**
   * The classes of codes that are not for signing in, per purpose and channel, e.g.
   * `{ contact: { sms: "security.contact_code" } }`: their templates say what the code is for. A code
   * of a purpose without a class is refused, never sent with the sign-in text.
   */
  purposeClasses?: Partial<Record<CustomerOtpPurpose, Partial<Record<CustomerOtpChannel, string>>>>;
  /**
   * The security classes, per channel, that tell a person a login was added to or removed from their
   * account (PR-EQ-013). Their variables: `event` (`login_linked`, `login_unlinked`) and `hint` (the
   * login, masked). Without them the sender has no `notice`, and adding a login is refused.
   */
  noticeClasses?: Partial<Record<CustomerOtpChannel, string>>;
  /**
   * The reference a delivery is recorded against. Default `cus:<userId>`. A product whose staff also
   * prove contact points names them here.
   */
  recipientRef?(message: { tenantId: string; userId: string }): string;
  /** The service context NOTIFY records the delivery under, for the customer's tenant. */
  context(tenantId: string): KernelContext;
}): CustomerOtpSender {
  const { notify, noticeClasses } = o;
  const notice: CustomerOtpSender["notice"] =
    noticeClasses && notify.sendSecurityNotice
      ? async (m) => {
          const cls = noticeClasses[m.channel];
          if (!cls)
            throw new IpbError("IPB-NTF-003", {
              detail: `no login notice class for ${m.channel}`,
              meta: { channel: m.channel },
            });
          const state = await notify.sendSecurityNotice!(o.context(m.tenantId), {
            class: cls,
            recipientRef: o.recipientRef?.(m) ?? `cus:${m.userId}`,
            channel: m.channel,
            address: m.to,
            vars: { event: m.event, hint: m.hint },
            ...(m.locale ? { locale: m.locale } : {}),
            idempotencyKey: m.idempotencyKey,
          });
          if (state !== "sent" && state !== "delivered")
            throw new IpbError(state === "killed" ? "IPB-NTF-004" : "IPB-NTF-003", {
              detail: "the notice was not sent",
              meta: { channel: m.channel, state },
            });
        }
      : undefined;
  return {
    ...(notice ? { notice } : {}),
    async send(m) {
      const cls = (m.purpose ? o.purposeClasses?.[m.purpose] : o.classes)?.[m.channel];
      if (!cls)
        throw new IpbError("IPB-NTF-003", {
          detail: `no ${m.purpose ?? "sign-in"} code class for ${m.channel}`,
          meta: { channel: m.channel, ...(m.purpose ? { purpose: m.purpose } : {}) },
        });
      const state = await o.notify.sendOneTimeCode(o.context(m.tenantId), {
        class: cls,
        recipientRef: o.recipientRef?.(m) ?? `cus:${m.userId}`,
        channel: m.channel,
        address: m.to,
        code: m.code,
        expiresAt: m.expiresAt,
        ...(m.locale ? { locale: m.locale } : {}),
        idempotencyKey: m.idempotencyKey,
      });
      if (state !== "sent" && state !== "delivered")
        throw new IpbError(state === "killed" ? "IPB-NTF-004" : "IPB-NTF-003", {
          detail: "the sign-in code was not sent",
          meta: { channel: m.channel, state },
        });
    },
  };
}

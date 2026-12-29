// Proving that a person holds a mobile number or an email address (EquatorCl PR-EQ-012; R1-D-556;
// IPB-02-01, IPB-02-05). For staff and customers alike: it proves an address, never an identity, and
// signs nobody in. It uses the one-time-code tables of customer sign-in (`connectors/0004`) under
// guards of its own, so a wrong code here never locks anyone out of signing in. The address and the
// code are kept only as hashes, and no hash of the address reaches the ledger (PR-EQ-064).
import {
  customerLogin,
  type CustomerChallenge,
  type CustomerOtpChannel,
  type CustomerOtpPurpose,
  type CustomerOtpSender,
  type SealedContactResolver,
} from "@infrabyx/contracts";
import {
  fromHex,
  keptHash,
  keptHashes,
  randomBytes,
  randomInt,
  sha256Hex,
  toBase64Url,
  type ValueHasher,
} from "@infrabyx/crypto";
import { contactPerson } from "./common.js";
import {
  customerIdentitySettings,
  customerRefused,
  reserveEverywhere,
  type CustomerAuthStore,
  type CustomerIdentitySettings,
} from "./customer.js";

/** `idpRef.purpose` of these codes: never a sign-in, step-up or login-change code. */
const PURPOSE = "contact_verify";
/** The purpose of a code to an account's own address (PR-LD-65): neither opens what the other does. */
const ACCOUNT_PURPOSE = "account_letter";
const CODE_GONE = "the code has expired or was used; ask for a new one";
const hash = (kind: string, ...parts: string[]) =>
  sha256Hex(`ipb-contact-${kind}:${JSON.stringify(parts)}`);

export interface ContactPoint {
  tenantId: string;
  /** The person's own id, from the verified session: `cus_…`, `usr_…` or the token's `sub`. */
  principalId: string;
  /** The session the person is in now (`sid`, or the device id). The code works only there. */
  session: string;
  channel: CustomerOtpChannel;
  /** An E.164 mobile number, or an email address for the `email` channel. */
  address: string;
}

/** An account whose address the product does not know (PR-LD-65). */
export interface AccountPoint {
  tenantId: string;
  /** The account, as `accounts` knows it (`ref` of a notification): its `sub`, or an id of yours. */
  ref: string;
  /** What the code opens and where: the letter's id with the id of this browser's own cookie. */
  session: string;
  channel: CustomerOtpChannel;
}

export interface VerifiedContact {
  channel: CustomerOtpChannel;
  /** As it was proved: trimmed, an email address in lower case. */
  address: string;
  verifiedAt: string;
}

export class ContactVerification {
  private readonly s: CustomerIdentitySettings;

  constructor(
    private readonly o: {
      store: CustomerAuthStore;
      /** Must know the purpose `contact` (`notifyOtpSender` with `purposeClasses`). */
      sender: CustomerOtpSender;
      /** The code settings of customer sign-in (`int.identity.customer.otp.*`). */
      settings?: Partial<CustomerIdentitySettings>;
      /**
       * Keeps the address's hash under the tenant's key (PR-EQ-064); the platform's own tenant needs
       * a key as well. Without it the short-lived rows of a code hold a plain hash of the address.
       */
      hasher?: ValueHasher;
      /** Finds an account's address for `startForAccount`: `customerContacts`, as in NOTIFY. */
      accounts?: SealedContactResolver;
      now?: () => number;
    },
  ) {
    this.s = customerIdentitySettings(o.settings);
  }

  private get now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private parse(p: ContactPoint) {
    for (const [name, v] of [
      ["tenantId", p.tenantId],
      ["principalId", p.principalId],
      ["session", p.session],
    ] as const)
      if (typeof v !== "string" || v.length < 1 || v.length > 200)
        throw new RangeError(`${name} is 1 to 200 characters`);
    let address: string;
    try {
      address = customerLogin(p.channel, p.address);
    } catch {
      throw customerRefused(
        "address",
        p.channel === "email" ? "an email address is needed" : "an E.164 mobile number is needed",
      );
    }
    const plain = hash("address", p.tenantId, address);
    return {
      address,
      to: keptHash(this.o.hasher, p.tenantId, plain),
      tos: keptHashes(this.o.hasher, p.tenantId, plain),
      // The person and the session together; the column holds 32 bytes in base64url.
      binding: toBase64Url(fromHex(hash("session", p.tenantId, p.principalId, p.session))),
      // Hashed, because the store's column is as long as an id.
      person: contactPerson(p.principalId),
    };
  }

  /**
   * Send a code to the address. Counted for the person, for the address in this workspace and for
   * the address in all workspaces together (IPB-SEC-019).
   */
  async start(p: ContactPoint & { locale?: string }): Promise<CustomerChallenge> {
    return this.begin(p, PURPOSE, "contact");
  }

  /**
   * Send a code to the address of an account whose person is signed out, such as the reader of a
   * letter with a secret link (PR-LD-65). The product names the account and never sees the address.
   * The same limits as `start`. It proves that the reader has the account's mailbox or phone today; it
   * is no sign-in. `no_address`: the account has none for this channel, or is closed.
   */
  async startForAccount(p: AccountPoint & { locale?: string }): Promise<CustomerChallenge> {
    const point = await this.pointOf(p);
    if (!point) throw customerRefused("no_address", "no code can be sent to this account");
    return this.begin(
      { ...point, ...(p.locale ? { locale: p.locale } : {}) },
      ACCOUNT_PURPOSE,
      "letter",
    );
  }

  /** Check that code, once. Refused when the account's address changed after it was sent. */
  async confirmForAccount(
    p: AccountPoint & { challengeId: string; code: string },
  ): Promise<Omit<VerifiedContact, "address">> {
    const point = await this.pointOf(p);
    if (!point) throw customerRefused("challenge", CODE_GONE);
    const { address: _, ...proved } = await this.finish(
      { ...point, challengeId: p.challengeId, code: p.code },
      ACCOUNT_PURPOSE,
    );
    return proved;
  }

  private async pointOf(p: AccountPoint): Promise<ContactPoint | null> {
    if (!this.o.accounts) throw new TypeError("a code to an account needs `accounts`");
    const { tenantId, ref, session, channel } = p;
    const found = await this.o.accounts.resolve({ ref }, channel, { tenantId });
    return found && { tenantId, principalId: ref, session, channel, address: found.address.open() };
  }

  private async begin(
    p: ContactPoint & { locale?: string },
    kept: string,
    purpose: CustomerOtpPurpose,
  ): Promise<CustomerChallenge> {
    const { address, to, binding, person } = this.parse(p);
    // The asker first, so that a refused one uses up nobody else's codes.
    const a = await this.o.store.reserveSend(p.tenantId, person, this.s, this.now);
    // One address does not get more codes because several people of one workspace name it.
    const b = await this.o.store.reserveSend(p.tenantId, `contact-to:${to}`, this.s, this.now);
    // Nor because people of several workspaces do (PR-LD-30). Last, so that a request the workspace
    // refuses uses up nothing that others need.
    await reserveEverywhere(
      this.o.store,
      "named",
      address,
      this.s,
      this.now,
      undefined,
      this.o.hasher,
    );
    const id = toBase64Url(randomBytes(16));
    const salt = toBase64Url(randomBytes(16));
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const expiresAt = this.now + this.s.codeTtlSeconds * 1000;
    await this.o.store.saveChallenge({
      id,
      tenantId: p.tenantId,
      userId: person,
      channel: p.channel,
      jkt: binding,
      idpRef: {
        purpose: kept,
        salt,
        code: keptHash(this.o.hasher, p.tenantId, hash("code", salt, code)),
        to,
      },
      attempts: 0,
      expiresAt,
    });
    await this.o.sender.send({
      tenantId: p.tenantId,
      userId: p.principalId,
      channel: p.channel,
      to: address,
      code,
      purpose,
      expiresAt: new Date(expiresAt),
      ...(p.locale ? { locale: p.locale } : {}),
      idempotencyKey: `otp:${id}`,
    });
    return {
      challengeId: id,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfter: new Date(Math.max(a.resendAfter, b.resendAfter)).toISOString(),
    };
  }

  /** The proved address, once. Refused for another person, session, address or purpose. */
  async confirm(p: ContactPoint & { challengeId: string; code: string }): Promise<VerifiedContact> {
    return this.finish(p, PURPOSE);
  }

  private async finish(
    p: ContactPoint & { challengeId: string; code: string },
    kept: string,
  ): Promise<VerifiedContact> {
    const { address, tos, binding, person } = this.parse(p);
    const c = await this.o.store.getChallenge(p.tenantId, p.challengeId);
    if (
      !c ||
      c.idpRef.purpose !== kept ||
      c.userId !== person ||
      c.jkt !== binding ||
      c.channel !== p.channel ||
      c.consumedAt !== undefined ||
      c.expiresAt <= this.now
    )
      throw customerRefused("challenge", CODE_GONE);
    await this.o.store.attempt(p.tenantId, c.id, this.s, this.now);
    const ok =
      /^[0-9]{6}$/.test(p.code) &&
      tos.includes(c.idpRef.to ?? "") &&
      keptHashes(this.o.hasher, p.tenantId, hash("code", c.idpRef.salt ?? "", p.code)).includes(
        c.idpRef.code ?? "",
      );
    await this.o.store.settle(p.tenantId, c.id, ok, this.s, this.now);
    if (!ok) throw customerRefused("code", "the code is wrong");
    return { channel: p.channel, address, verifiedAt: new Date(this.now).toISOString() };
  }
}

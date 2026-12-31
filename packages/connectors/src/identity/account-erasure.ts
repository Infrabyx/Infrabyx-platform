// Erasing a customer's account at the identity provider, and the accounts nobody ever signed in to
// (PR-LD-17; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026; R1-D-672). The two handlers for
// `Erasures` of @infrabyx/tenancy, which asks, approves, waits and keeps the order. Off until the
// owner's yes for a product: nothing here runs by itself.
//   close   nobody signs in from now on. The database refuses it (connectors/0027), so a sign-in that
//           is on its way is refused too. The account stays as it is at the provider.
//   purge   at the provider: disabled, looked at again, deleted, and looked for once more. Then the
//           rows. The mark stays, so that the id is never given to anybody else.
import type { ErasureHandler, ErasurePlace, ErasureWork } from "@infrabyx/contracts";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { ConflictError, ERASURE_RECORDS } from "@infrabyx/tenancy";
import { contactPerson } from "./common.js";
import { LOCK_BROWSERS, LOCK_CODES, LOCKED_PLACE, type KeptRecords } from "./locked-records.js";

/** The account as the provider has it now. */
export interface IdpAccountState {
  enabled: boolean;
  createdAt: Date;
}
/** What the handlers need from an adapter. Each throws when the provider gives no clear answer. */
export interface AccountErasureIdp {
  /** `undefined`: the provider says that there is no such account. It throws for another tenant's. */
  account(tenantId: string, userId: string): Promise<IdpAccountState | undefined>;
  /** Nobody signs in there any more, and every session ends. */
  disable(tenantId: string, userId: string): Promise<void>;
  remove(tenantId: string, userId: string): Promise<void>;
  endSession(userId: string, session: string): Promise<void>;
  /** Nothing but the login: no way to sign in, no session, nothing linked. */
  untouched(tenantId: string, userId: string): Promise<boolean>;
  /** What the provider itself keeps of an account it has deleted, and who must remove it. */
  readonly keeps?: string;
}

/** The customers' accounts of a workspace that is erased as a whole (PR-LD-20). */
export interface WorkspaceAccounts {
  idp: AccountErasureIdp;
  /** Ids of the workspace's customers, in ascending order, after `after`; from your own table. */
  next(tx: Tx, after: string | null, limit: number): Promise<readonly string[]>;
}

export interface CustomerAccountErasureOptions {
  audit: AuditSink;
  /**
   * Where your product keeps something about the account, as a handler of your own: its places come
   * after the ones here. `"nothing"` only when no table, file or index of yours names it; also think
   * of what other packages keep under the person's id (guide §7nh).
   */
  own: ErasureHandler | "nothing";
  /**
   * Whether another account of your product signs in with this account now (PR-UDF-176). It is asked in
   * the transaction of the step: at the request, at the closing, and before the account is removed.
   * True once, and the sign-in is left alone for the whole erasure: only what `own` names is erased, and
   * the report says why. Anything but true or false stops the step. Without it every account goes.
   * An erasure that is repeated after a restore follows the closing of then, and is asked again before
   * the removal. An account that the provider no longer has is not in use.
   */
  signInInUse?(tx: Tx, w: ErasureWork): Promise<boolean>;
}

/** An account of the list is at least this old. */
export const UNUSED_ACCOUNT_MIN_DAYS = 30;
/** Accounts removed at the provider in one transaction, and looked at in one. */
const PER_BATCH = 20;
const LOOKED_AT = 100;

export const ACCOUNT_PLACE = "identity:account";
export const HISTORY_PLACE = "identity:account.history";
const KEPT_PLACE = "identity:account.used_since";

export const accountHashOf = (userId: string): string => sha256Hex(`customer:${userId}`);
const knownHashOf = (userId: string): string => sha256Hex(`customer-known:${userId}`);

/** Every statement names all three values, so that PostgreSQL knows their types. */
const BY_ID = "user_id = any($2::text[]) and $3::text[] is not null";
/**
 * The tables of this package, each with the condition for "of these accounts" and its own time.
 * `$2` holds the ids, and `$3` the names under which a check of an address keeps a code.
 */
const TABLES: ReadonlyArray<{
  place: string;
  of: string;
  made: string;
  /** Where the product keeps the record longer, it is locked instead of deleted (R1-D-817). */
  record?: { kind: keyof KeptRecords; row: string; lock: string };
}> = [
  {
    place: "connectors.customer_device",
    of: BY_ID,
    made: "created_at",
    record: {
      kind: "browsers",
      row: "tenant_id, user_id, jkt, coalesce(revoked_at, last_used_at) as ended_at",
      lock: LOCK_BROWSERS,
    },
  },
  {
    place: "connectors.customer_known_key",
    of: BY_ID,
    made: "signed_out_at",
    record: {
      kind: "browsers",
      row: "tenant_id, user_id, jkt, signed_out_at as ended_at",
      lock: LOCK_BROWSERS,
    },
  },
  { place: "connectors.customer_second_login", of: BY_ID, made: "linked_at" },
  {
    place: "connectors.customer_verified_email",
    of: BY_ID,
    made: "verified_at",
  },
  {
    place: "connectors.customer_factor_reset",
    of: BY_ID,
    made: "requested_at",
  },
  {
    place: "connectors.customer_otp_challenge",
    of: `user_id = any($2::text[] || array(
      select p || u from unnest($2::text[]) u, unnest(array['factor-hold:', 'factor:']) p) || $3::text[])`,
    made: "created_at",
    record: { kind: "codes", row: "*", lock: LOCK_CODES },
  },
  {
    place: "connectors.customer_unused_account",
    of: BY_ID,
    made: "opened_at",
  },
];
/** Why the account and the rows of this package stay when another account signs in with it. */
const IN_USE = "another account of the product signs in with it";
const contacts = (users: readonly string[]) => users.map(contactPerson);
const LIST_TABLES = TABLES.filter((t) => /(otp_challenge|unused_account)$/.test(t.place));

const count = async (tx: Tx, sql: string, values: unknown[]): Promise<number> =>
  Number((await tx.query<{ n: string }>(sql, values)).rows[0]!.n);

const countOf = (tx: Tx, t: (typeof TABLES)[number], w: ErasureWork) =>
  count(tx, `select count(*) as n from ${t.place} where tenant_id = $1 and (${t.of})`, [
    w.tenantId,
    [...w.targets],
    contacts(w.targets),
  ]);

async function eraseRows(
  tx: Tx,
  t: (typeof TABLES)[number],
  w: ErasureWork & { size: number; cutoff: Date },
  users: readonly string[],
  keep: KeptRecords,
): Promise<{ erased: number; finished: boolean }> {
  const record = t.record && keep[t.record.kind] ? t.record : undefined;
  // `ctid` is safe here: the rows are deleted by the statement that finds them.
  const r = await tx.query(
    `with gone as (
       delete from ${t.place} where ctid = any(array(
          select ctid from ${t.place} where tenant_id = $1 and (${t.of}) and ${t.made} <= $4 limit $5))
        returning ${record?.row ?? "1"})
     ${record ? `, locked as (${record.lock})` : ""}
     select 1 from gone`,
    [w.tenantId, [...users], contacts(users), w.cutoff, w.size],
  );
  return { erased: r.rows.length, finished: r.rows.length < w.size };
}

interface Mark {
  account_hash: string;
  erased_at: Date | null;
  kept_at: Date | null;
}
const marks = async (tx: Tx, w: ErasureWork): Promise<Map<string, Mark>> =>
  new Map(
    (
      await tx.query<Mark>(
        `select account_hash, erased_at, kept_at from connectors.customer_account_erasure
          where tenant_id = $1 and erasure_id = $2`,
        [w.tenantId, w.id],
      )
    ).rows.map((m) => [m.account_hash, m]),
  );
export const lockAccount = (tx: Tx, hash: string) =>
  tx.query("select connectors.customer_account_lock($1, true)", [hash]);
export const markAccount = (tx: Tx, w: ErasureWork, hash: string, what?: "kept_at") =>
  tx.query(
    `insert into connectors.customer_account_erasure (tenant_id, account_hash, erasure_id${what ? `, ${what}` : ""})
     values ($1, $2, $3${what ? ", clock_timestamp()" : ""}) on conflict do nothing`,
    [w.tenantId, hash, w.id],
  );

/**
 * Remove one account at the provider and prove it. False when it was made after the cutoff: then it
 * is not the account that was meant, and it stays. `first: "disable"` for an account that was in
 * use. One of a list is not disabled: when its removal fails, it must be found as it was.
 */
export async function removeAccount(
  tx: Tx,
  idp: AccountErasureIdp,
  w: ErasureWork & { cutoff: Date },
  userId: string,
  hash: string,
  first?: "disable",
): Promise<boolean> {
  const there = await idp.account(w.tenantId, userId);
  if (there) {
    if (!(there.createdAt.getTime() <= w.cutoff.getTime())) return false;
    if (first) {
      await idp.disable(w.tenantId, userId);
      const now = await idp.account(w.tenantId, userId);
      if (now?.enabled !== false)
        throw new ConflictError("the account could not be disabled first");
    }
    await idp.remove(w.tenantId, userId);
    if (await idp.account(w.tenantId, userId))
      throw new ConflictError("the identity provider still has the account");
  }
  // Also when it was gone before: a run that broke after the removal comes here again.
  await tx.query(
    `update connectors.customer_account_erasure set erased_at = clock_timestamp()
      where tenant_id = $1 and account_hash = $2 and erasure_id = $3 and erased_at is null`,
    [w.tenantId, hash, w.id],
  );
  return true;
}

/** How many of these accounts the provider still has; asked again for every one. */
async function stillThere(
  idp: AccountErasureIdp,
  tenantId: string,
  users: readonly string[],
): Promise<number> {
  let n = 0;
  for (let i = 0; i < users.length; i += 10)
    n += (await Promise.all(users.slice(i, i + 10).map((u) => idp.account(tenantId, u)))).filter(
      Boolean,
    ).length;
  return n;
}

const STAYS = {
  guard:
    "counts of codes that were sent or wrong, under a hash of the account; the daily clean-up removes them",
  mark: "a hash of the account's id, so that the id is never given to anybody else",
  open: "a hash of the account's id: its sign-in was closed for a time and is open again",
  revoked: "a hash of the account's id, for a day; the daily clean-up removes it",
  locked:
    "the record of sign-ins, locked: used for nothing, opened only for a legal hold or an authority's written order; the daily clean-up deletes it when its days are over",
  ledger:
    "the audit ledger is never changed; it names the account by a hash, and by its id in the entries of what the person did",
} as const;

async function stays(tx: Tx, w: ErasureWork, keep: KeptRecords): Promise<ErasurePlace[]> {
  const locked = await count(
    tx,
    `select count(*) as n from ${LOCKED_PLACE} where tenant_id = $1 and user_id = any($2::text[])`,
    [w.tenantId, [...w.targets, ...contacts(w.targets)]],
  );
  const guards = await count(
    tx,
    "select count(*) as n from connectors.customer_otp_guard where tenant_id = $1 and account_hash = any($2::text[])",
    [w.tenantId, w.targets.flatMap((u) => [accountHashOf(u), knownHashOf(u)])],
  );
  return [
    { place: "connectors.customer_otp_guard", does: "stay", count: guards, why: STAYS.guard },
    { place: "connectors.customer_account_erasure", does: "stay", count: null, why: STAYS.mark },
    { place: "connectors.session_revocation", does: "stay", count: null, why: STAYS.revoked },
    ...(locked || keep.codes || keep.browsers
      ? [{ place: LOCKED_PLACE, does: "stay", count: locked, why: STAYS.locked } as const]
      : []),
    ...ERASURE_RECORDS,
    { place: "audit.ledger", does: "stay", count: null, why: STAYS.ledger },
  ];
}

/** The handler for `account`: one customer's account. */
export function accountErasure(
  idp: AccountErasureIdp,
  o: CustomerAccountErasureOptions,
  keep: KeptRecords,
): ErasureHandler {
  if (o.own !== "nothing" && typeof o.own?.plan !== "function")
    throw new TypeError('`own` names the places of your product, or is "nothing"');
  const own = o.own === "nothing" ? undefined : o.own;
  if (o.signInInUse && !own)
    throw new TypeError("where a sign-in can be in use twice, `own` says what is erased then");
  const table = (place: string) => TABLES.find((t) => t.place === place);
  const mine = (place: string) =>
    place === ACCOUNT_PLACE || place === LOCKED_PLACE || table(place) !== undefined;
  const ownPlaces = (places: ErasurePlace[]) => {
    const taken = places.find((p) => mine(p.place));
    if (taken) throw new TypeError(`${taken.place} is a place of the platform`);
    return places;
  };
  /**
   * Whether the sign-in is left alone. Once it is, it stays so: by the plan, by the mark, or because
   * the closing left no mark. `ask`: the product is asked where nothing has decided it yet.
   */
  const left = async (
    tx: Tx,
    w: ErasureWork,
    ask: "at_plan" | "at_close" | "at_removal" | "no",
  ): Promise<boolean> => {
    if (w.plan?.some((p) => p.place === ACCOUNT_PLACE && p.does === "stay")) return true;
    const mark = [...(await marks(tx, w)).values()][0];
    if (mark?.kept_at) return true;
    if (mark?.erased_at || !o.signInInUse) return false;
    // A repetition does what was done then: the restored rows may show an older state of the product.
    if (ask === "at_close" && w.extra) return w.extra["sign_in_stays"] === true;
    if (ask !== "at_close" && !mark && w.plan) return true;
    // While it is closed only the removal can open it again, so nothing earlier asks.
    if (ask === "no" || (ask === "at_plan" && mark)) return false;
    const used: unknown = await o.signInInUse(tx, w);
    if (typeof used !== "boolean")
      throw new TypeError("your product did not say whether the sign-in is in use");
    return used;
  };
  /** The same places when the sign-in stays: nothing of them is erased. */
  const kept = async (tx: Tx, w: ErasureWork): Promise<ErasurePlace[]> => {
    const out: ErasurePlace[] = [
      {
        place: ACCOUNT_PLACE,
        does: "stay",
        count: await stillThere(idp, w.tenantId, w.targets),
        why: IN_USE,
      },
    ];
    for (const t of TABLES)
      out.push({ place: t.place, does: "stay", count: await countOf(tx, t, w), why: IN_USE });
    // Planned before it was known: the provider's history of a live account is not to be removed.
    if (w.plan?.some((p) => p.place === HISTORY_PLACE))
      out.push({ place: HISTORY_PLACE, does: "stay", count: null, why: IN_USE });
    // Without a mark nothing was closed or ended.
    const closed = (await marks(tx, w)).size > 0;
    const mark = "connectors.customer_account_erasure";
    return [
      ...out,
      ...(await stays(tx, w, keep))
        .filter((p) => closed || ![mark, "connectors.session_revocation"].includes(p.place))
        .map((p) => (p.place === mark ? { ...p, why: STAYS.open } : p)),
    ];
  };
  const places = async (tx: Tx, w: ErasureWork, ask: "at_plan" | "no"): Promise<ErasurePlace[]> => {
    if (await left(tx, w, ask)) return kept(tx, w);
    const out: ErasurePlace[] = [
      { place: ACCOUNT_PLACE, does: "erase", count: await stillThere(idp, w.tenantId, w.targets) },
    ];
    for (const t of TABLES)
      out.push({ place: t.place, does: "erase", count: await countOf(tx, t, w) });
    if (idp.keeps)
      out.push({ place: HISTORY_PLACE, does: "elsewhere", count: null, why: idp.keeps });
    return [...out, ...(await stays(tx, w, keep))];
  };
  /** From here on nobody signs in, and every session of the account is over. Gives the provider's sessions. */
  const shut = async (tx: Tx, w: ErasureWork, user: string, hash: string): Promise<string[]> => {
    await markAccount(tx, w, hash);
    const ended = (
      await tx.query<{ idp_session: string }>(
        `update connectors.customer_device
            set revoked_at = clock_timestamp(), revoked_reason = 'revoked'
          where tenant_id = $1 and user_id = $2 and revoked_at is null returning idp_session`,
        [w.tenantId, user],
      )
    ).rows.map((d) => d.idp_session);
    for (const [kind, subject] of [["user", user], ...ended.map((s) => ["session", s])] as const)
      await tx.query(
        `insert into connectors.session_revocation as r
           (id, tenant_id, kind, subject_hash, not_before, reason, expires_at)
         values ($1, $2, $3, $4, clock_timestamp(), 'revoke_sessions', now() + interval '1 day')
         on conflict (tenant_id, kind, subject_hash) do update
           set not_before = greatest(r.not_before, excluded.not_before),
               reason = excluded.reason, expires_at = greatest(r.expires_at, excluded.expires_at)`,
        [newId("rvk"), w.tenantId, kind, sha256Hex(`${kind}:${subject}`)],
      );
    await o.audit.record(tx, {
      action: "identity.customer.account.close",
      resourceType: "identity.customer_account",
      resourceId: hash,
      after: { erasure: w.id, signed_out: ended.length },
    });
    return ended;
  };
  /** Rows go only after the account: those of one that is still at the provider stay with it. */
  const goneOf = async (tx: Tx, w: ErasureWork) => {
    const known = await marks(tx, w);
    return w.targets.filter((u) => known.get(accountHashOf(u))?.erased_at);
  };
  return {
    async plan(tx, w) {
      const own_ = ownPlaces((await own?.plan(tx, w)) ?? []);
      const all = await places(tx, w, "at_plan");
      if (![...all, ...own_].some((p) => p.does === "erase" && p.count))
        throw new ConflictError(
          all[0]!.does === "stay"
            ? "the sign-in stays, and your product holds nothing else of this account"
            : "there is no such account in this tenant",
        );
      return [...all, ...own_];
    },
    async close(tx, w) {
      const sessions: Array<{ user: string; session: string }> = [];
      for (const user of w.targets) {
        const hash = accountHashOf(user);
        await lockAccount(tx, hash);
        if (await left(tx, w, "at_close")) {
          await o.audit.record(tx, {
            action: "identity.customer.account.stays",
            resourceType: "identity.customer_account",
            resourceId: hash,
            after: { erasure: w.id, why: "in_use" },
          });
          continue;
        }
        for (const session of await shut(tx, w, user, hash)) sessions.push({ user, session });
      }
      await own?.close(tx, w);
      // The platform refuses these sessions already; the provider's end is on top of it.
      for (const s of sessions) await idp.endSession(s.user, s.session).catch(() => undefined);
    },
    async reopen(tx, w) {
      for (const user of w.targets) {
        const hash = accountHashOf(user);
        await lockAccount(tx, hash);
        const opened = await tx.query(
          `delete from connectors.customer_account_erasure
            where tenant_id = $1 and account_hash = $2 and erasure_id = $3 returning 1`,
          [w.tenantId, hash, w.id],
        );
        // Its sign-in was never closed.
        if (o.signInInUse && !opened.rows.length) continue;
        await o.audit.record(tx, {
          action: "identity.customer.account.reopen",
          resourceType: "identity.customer_account",
          resourceId: hash,
          after: { erasure: w.id },
        });
      }
      await own?.reopen(tx, w);
    },
    ...(own?.registerExtra || o.signInInUse
      ? {
          async registerExtra(tx: Tx, w: ErasureWork) {
            const extra = (await own?.registerExtra?.(tx, w)) ?? {};
            return o.signInInUse ? { ...extra, sign_in_stays: await left(tx, w, "no") } : extra;
          },
        }
      : {}),
    async eraseBatch(tx, w) {
      const t = table(w.place);
      if (t) return eraseRows(tx, t, w, await goneOf(tx, w), keep);
      if (w.place !== ACCOUNT_PLACE) {
        if (!own) throw new TypeError(`nobody erases ${w.place}`);
        return own.eraseBatch(tx, w);
      }
      const known = await marks(tx, w);
      let erased = 0;
      let later = 0;
      let passed = 0;
      const most = Math.min(w.size, PER_BATCH);
      for (const user of w.targets) {
        const hash = accountHashOf(user);
        const m = known.get(hash);
        if (!m && !(o.signInInUse && (await left(tx, w, "no"))))
          throw new ConflictError("the account was never closed");
        if (m?.erased_at) continue;
        if (erased === most) return { erased, finished: false };
        await lockAccount(tx, hash);
        // One that is gone already, by a run that broke after the removal or by hand, is in use by nobody.
        const there = o.signInInUse && (await idp.account(w.tenantId, user));
        if (there && (await left(tx, w, "at_removal"))) {
          // A removal that broke off had switched it off. Neither "it stays" nor a removal is right then.
          if (m && !there.enabled)
            throw new ConflictError(
              "another account signs in with it, but it is switched off at the identity provider: switch it on there first",
            );
          // From here on people sign in to it again.
          await tx.query(
            `update connectors.customer_account_erasure set kept_at = clock_timestamp()
              where tenant_id = $1 and account_hash = $2 and erasure_id = $3 and kept_at is null`,
            [w.tenantId, hash, w.id],
          );
          passed++;
          continue;
        }
        // Left at the closing, and gone since: its rows go too.
        if (!m) await shut(tx, w, user, hash);
        if (await removeAccount(tx, idp, w, user, hash, "disable")) erased++;
        else later++;
      }
      return { erased, passed, finished: later === 0 };
    },
    async remaining(tx, w) {
      return [...(await places(tx, w, "no")), ...ownPlaces((await own?.remaining(tx, w)) ?? [])];
    },
  };
}

type Unused = (tenantId: string, userId: string) => Promise<boolean>;

/** The rows of accounts that nobody ever signed in to, old enough for the list. */
const oldEnough = `select u.user_id, u.opened_at from connectors.customer_unused_account u
  where u.tenant_id = $1 and u.opened_at <= clock_timestamp() - make_interval(days => ${UNUSED_ACCOUNT_MIN_DAYS})
    and not exists (select 1 from connectors.customer_device d
                     where d.tenant_id = u.tenant_id and d.user_id = u.user_id)`;

/**
 * The handler for `account_list`: accounts whose code was never confirmed. Nothing is closed: each
 * is looked at again when it is removed, and one that was used since the request stays.
 */
export function unusedAccountErasure(
  idp: AccountErasureIdp,
  empty: Unused,
  keep: KeptRecords,
): ErasureHandler {
  const table = (place: string) => LIST_TABLES.find((t) => t.place === place);
  const gone = async (tx: Tx, w: ErasureWork) => {
    const known = await marks(tx, w);
    const at = (what: "erased_at" | "kept_at") =>
      w.targets.filter((u) => known.get(accountHashOf(u))?.[what]);
    return { erased: at("erased_at"), kept: at("kept_at") };
  };
  return {
    async plan(tx, w) {
      const old = new Set(
        (
          await tx.query<{ user_id: string }>(`${oldEnough} and u.user_id = any($2::text[])`, [
            w.tenantId,
            [...w.targets],
          ])
        ).rows.map((r) => r.user_id),
      );
      const wrong = w.targets.filter((u) => !old.has(u)).length;
      if (wrong)
        throw new ConflictError(
          `${wrong} of these accounts are in use, or younger than ${UNUSED_ACCOUNT_MIN_DAYS} days`,
        );
      for (const u of w.targets)
        if ((await empty(w.tenantId, u)) !== true)
          throw new ConflictError("your product holds something for one of these accounts");
      const out: ErasurePlace[] = [
        { place: ACCOUNT_PLACE, does: "erase", count: w.targets.length },
      ];
      for (const t of LIST_TABLES)
        out.push({ place: t.place, does: "erase", count: await countOf(tx, t, w) });
      out.push({
        place: KEPT_PLACE,
        does: "stay",
        count: 0,
        why: "used since the request, or not clear: left as it was",
      });
      return [...out, ...(await stays(tx, w, keep))];
    },
    async close() {},
    async reopen() {},
    async eraseBatch(tx, w) {
      const t = table(w.place);
      if (t) return eraseRows(tx, t, w, (await gone(tx, w)).erased, keep);
      if (w.place !== ACCOUNT_PLACE) throw new TypeError(`nobody erases ${w.place}`);
      const known = await marks(tx, w);
      const most = Math.min(w.size, PER_BATCH);
      let erased = 0;
      let passed = 0;
      for (const user of w.targets) {
        const hash = accountHashOf(user);
        const m = known.get(hash);
        if (m?.erased_at || m?.kept_at) continue;
        if (erased === most || erased + passed === LOOKED_AT)
          return { erased, passed, finished: false };
        // From here on a first sign-in waits, and is refused once the account is gone.
        await lockAccount(tx, hash);
        const unused = await tx.query(
          `${oldEnough} and u.user_id = $2
              and (u.claimed_at is null or u.claimed_at <= clock_timestamp() - interval '3 minutes')
              and u.opened_at <= $3
              and not exists (select 1 from connectors.customer_otp_challenge c
                               where c.tenant_id = u.tenant_id and c.user_id = u.user_id
                                 and (c.expires_at > clock_timestamp() or c.created_at > $3))
            for update of u`,
          [w.tenantId, user, w.cutoff],
        );
        // Gone at the provider already: a run that broke after the removal, or somebody by hand.
        const there = unused.rows.length ? await idp.account(w.tenantId, user) : undefined;
        const same =
          unused.rows.length === 1 &&
          (there === undefined ||
            ((await idp.untouched(w.tenantId, user)) && (await empty(w.tenantId, user)) === true));
        await markAccount(tx, w, hash, same ? undefined : "kept_at");
        if (!same) passed++;
        else if (await removeAccount(tx, idp, w, user, hash)) erased++;
        else throw new ConflictError("the account was made after the start");
      }
      return { erased, passed, finished: true };
    },
    async remaining(tx, w) {
      const { erased, kept } = await gone(tx, w);
      const meant = w.targets.filter((u) => !kept.includes(u));
      const rest = { ...w, targets: meant };
      const out: ErasurePlace[] = [
        {
          place: ACCOUNT_PLACE,
          does: "erase",
          count: meant.length - erased.length + (await stillThere(idp, w.tenantId, erased)),
        },
      ];
      for (const t of LIST_TABLES)
        out.push({ place: t.place, does: "erase", count: await countOf(tx, t, rest) });
      out.push({
        place: KEPT_PLACE,
        does: "stay",
        count: kept.length,
        why: "used since the request, or not clear: left as it was",
      });
      return [...out, ...(await stays(tx, w, keep))];
    },
  };
}

export interface UnusedAccount {
  userId: string;
  openedAt: Date;
}
/**
 * For the page where a person asks: accounts of the tenant that a list may name. `next` goes on
 * after the last one that was looked at.
 */
export async function unusedAccounts(
  kernel: MutationKernel,
  ctx: KernelContext,
  empty: Unused,
  o: { limit?: number; after?: string } = {},
): Promise<{ accounts: UnusedAccount[]; next?: string }> {
  const limit = o.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    throw new RangeError("limit is an integer from 1 to 500");
  const { rows } = await kernel.read(ctx, (tx) =>
    tx.query<{ user_id: string; opened_at: Date }>(
      `${oldEnough} and u.user_id > $3 order by u.user_id limit $2`,
      [ctx.tenantId, limit, o.after ?? ""],
    ),
  );
  const accounts: UnusedAccount[] = [];
  for (const r of rows)
    if ((await empty(ctx.tenantId, r.user_id)) === true)
      accounts.push({ userId: r.user_id, openedAt: new Date(r.opened_at) });
  return { accounts, ...(rows.length === limit ? { next: rows.at(-1)!.user_id } : {}) };
}

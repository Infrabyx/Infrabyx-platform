// PLEDGE_DEP, LIEN_RTA and PRICE_FEED contract cases (IPB-01-15; Finbyx PR-FBX-909, R1-D-433,
// ADR-0019). The fakes (here) and the stub-shaped adapters (against their stubs, `@infrabyx/connectors`)
// all pass them: a pledge runs Part 7.3's lifecycle to CONFIRMED and on to CLOSED or INVOKED; a pledge
// the pledgee has accepted cannot be cancelled by the pledgor (`not_cancellable`); the same request id
// and body answer the same pledge with one taken, the id with another body is `IPB-PORT-004`; a PAN
// anywhere in a body, or a call class above CONFIDENTIAL, is refused `IPB-PORT-003` before anything is
// taken; a lien runs the same way to REVOKED and REDEEMED; a price snapshot carries its file's hash and
// the file's own date, the newest on or before the date asked, and none for a date before every file.
// The pledgee's and lienee's statements (PR-FBX-928, R1-D-460) list only what is in force in that
// name at the end of the date asked, never another pledgee's, and refuse a date after today in
// India, personal data and a REGULATED call before anything is sent.
import { expect } from "vitest";
import { findAadhaarLike } from "@infrabyx/contracts/aadhaar";
import {
  LienRecordSchema,
  LieneeStatementSchema,
  PledgeRecordSchema,
  PledgeeStatementSchema,
  PriceSnapshotSchema,
  exactPriceSnapshot,
  indiaDate,
  pledgedLinesOfAgreement,
  portDefaultDataClass,
  priceSnapshotAge,
  type LienRequest,
  type LienRtaPort,
  type LieneeStatementQuery,
  type PledgeDepPort,
  type PledgeRequest,
  type PledgeeStatementQuery,
  type PriceFeedPort,
  type PriceKind,
} from "@infrabyx/contracts/ports";
import { ulid } from "@infrabyx/crypto";
import type { LienRtaFixtures, PledgeDepFixtures, PriceFeedFixtures } from "@infrabyx/fakes";
import type { ContractCase } from "../contract.js";
export {
  FakeLienRta,
  FakePledgeDepository,
  FakePriceFeed,
  lienRtaFakeFixtures,
  pledgeDepFakeFixtures,
  priceFeedFakeFixtures,
  type FakePriceFile,
  type LienRtaFixtures,
  type PledgeDepFixtures,
  type PriceFeedFixtures,
} from "@infrabyx/fakes";

/** Two real-format ISINs (check digits valid) and two AMFI scheme codes. Test data only. */
export const COLLATERAL_ISINS = ["INE002A01018", "INE009A01021"] as const;
export const COLLATERAL_SCHEMES = ["120503", "118550"] as const;

const T = () => new Date(Date.now() + 86_400_000).toISOString();
const uniq = () => ulid().toLowerCase();
/** A run-unique 16-digit CDSL-shaped account id. */
const account = () => `1208${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}`;
/** A run-unique NSDL-shaped pledgee account id. */
const pledgeeAccount = () => `IN${String(Math.floor(Math.random() * 1e14)).padStart(14, "0")}`;
/** Today and the day after tomorrow in India, the dates a statement is asked for. */
const today = () => indiaDate(new Date());
const future = () => indiaDate(new Date(Date.now() + 2 * 86_400_000));

export const collateralSamples = {
  pledge: (o: Partial<PledgeRequest> = {}): PledgeRequest => ({
    pledgeRequestId: `plr_${uniq()}`,
    pledgorAccount: account(),
    pledgeeAccount: "IN30000000000002",
    agreementNo: `LAS-${uniq()}`,
    securities: [{ isin: COLLATERAL_ISINS[0], units: "100" }],
    expiresAt: T(),
    ...o,
  }),
  lien: (o: Partial<LienRequest> = {}): LienRequest => ({
    lienRequestId: `lnr_${uniq()}`,
    folio: String(Math.floor(Math.random() * 1e9)).padStart(9, "1"),
    lieneeRef: "lender_01",
    agreementNo: `LAMF-${uniq()}`,
    units: [{ scheme_code: COLLATERAL_SCHEMES[0], units: "10.5" }],
    expiresAt: T(),
    ...o,
  }),
};

type Refusal = { code: string | undefined; reason: string | undefined };
const clean = (v: unknown) => {
  expect(findAadhaarLike(JSON.stringify(v), { letters: "join" })).toEqual([]);
  expect(JSON.stringify(v)).not.toMatch(/[A-Z]{5}[0-9]{4}[A-Z]/);
};
const refusal = (pr: Promise<unknown>): Promise<Refusal> =>
  pr.then(
    () => ({ code: "resolved", reason: undefined }),
    (e: { code?: string; meta?: { reason?: string }; message?: string }) => {
      clean({ code: e.code, meta: e.meta, message: e.message });
      return { code: e.code, reason: e.meta?.reason };
    },
  );

export function pledgeDepContractCases<P extends PledgeDepPort>(
  fx: PledgeDepFixtures<P>,
): Array<ContractCase<P>> {
  const wellFormed = (p: P, r: unknown) => {
    expect(PledgeRecordSchema.safeParse(r).success, JSON.stringify(r)).toBe(true);
    expect((r as { adapter: string }).adapter).toBe(p.descriptor.adapter);
    clean(r);
  };
  const confirmed = async (p: P) => {
    const req = collateralSamples.pledge();
    const r = await p.requestPledge(req);
    wellFormed(p, r);
    expect(r.state).toBe("PENDING_BORROWER_OTP");
    // A provider without a page of its own leaves it out (PR-UDF-1005 (2)).
    if (r.borrowerStep)
      expect(Date.parse(r.borrowerStep.expiresAt)).toBeGreaterThan(Date.parse(r.updatedAt));
    for (const s of ["PENDING_DP_APPROVAL", "ACCEPTED", "CONFIRMED"] as const)
      await fx.advance(p, req.pledgeRequestId, s);
    const c = await p.pledgeStatus(req.pledgeRequestId);
    wellFormed(p, c);
    expect(c.state).toBe("CONFIRMED");
    expect(c.borrowerStep).toBeUndefined();
    expect(c.pledgeRef).toBeDefined();
    return { req, ref: c.pledgeRef as string };
  };
  return [
    {
      name: "is IN and at most CONFIDENTIAL, the port's default",
      async run(p) {
        expect(p.descriptor.residency).toBe("IN");
        expect(p.descriptor.maxDataClass).toBe("CONFIDENTIAL");
        expect(portDefaultDataClass("PLEDGE_DEP")).toBe("CONFIDENTIAL");
      },
    },
    {
      name: "runs Part 7.3's lifecycle to CONFIRMED, then to CLOSED on closure",
      method: "requestClosure",
      async run(p) {
        const { req, ref } = await confirmed(p);
        const releaseRef = `cls_${uniq()}`;
        const c = await p.requestClosure(ref, { requestId: releaseRef });
        expect(c.state).toBe("CLOSURE_REQUESTED");
        // PR-FBX-978 (1): the record echoes the lender's release reference.
        expect(c.lastAction).toEqual({ kind: "CLOSURE", requestId: releaseRef });
        await fx.advance(p, req.pledgeRequestId, "CLOSED");
        const closed = await p.pledgeStatus(req.pledgeRequestId);
        expect(closed.state).toBe("CLOSED");
        // Read back from the depository, as after a restart.
        expect(closed.lastAction).toEqual({ kind: "CLOSURE", requestId: releaseRef });
      },
    },
    {
      name: "invokes a confirmed pledge, in part, to INVOKED",
      method: "invokePledge",
      async run(p) {
        const { req, ref } = await confirmed(p);
        const action = {
          requestId: `inv_${uniq()}`,
          securities: [{ isin: COLLATERAL_ISINS[0], units: "40" }],
        };
        const i = await p.invokePledge(ref, action);
        expect(i.state).toBe("INVOCATION_REQUESTED");
        expect(i.lastAction).toEqual({ kind: "INVOCATION", requestId: action.requestId });
        // The same request id and body is the same invocation.
        expect((await p.invokePledge(ref, action)).state).toBe("INVOCATION_REQUESTED");
        await fx.advance(p, req.pledgeRequestId, "INVOKED");
        expect((await p.pledgeStatus(req.pledgeRequestId)).state).toBe("INVOKED");
        expect(await refusal(p.requestClosure(ref, { requestId: `cls_${uniq()}` }))).toMatchObject({
          reason: "invalid_state",
        });
      },
    },
    {
      name: "lets the pledgor cancel before acceptance, never after (Part 7.3)",
      method: "cancelPledge",
      async run(p) {
        const early = collateralSamples.pledge();
        await p.requestPledge(early);
        expect((await p.cancelPledge(early.pledgeRequestId)).state).toBe("REJECTED");
        const late = collateralSamples.pledge();
        await p.requestPledge(late);
        await fx.advance(p, late.pledgeRequestId, "PENDING_DP_APPROVAL");
        await fx.advance(p, late.pledgeRequestId, "ACCEPTED");
        expect(await refusal(p.cancelPledge(late.pledgeRequestId))).toEqual({
          code: "IPB-PORT-001",
          reason: "not_cancellable",
        });
        expect((await p.pledgeStatus(late.pledgeRequestId)).state).toBe("ACCEPTED");
      },
    },
    {
      name: "records the depository's failures with their reason",
      async run(p) {
        const otp = collateralSamples.pledge();
        await p.requestPledge(otp);
        await fx.advance(p, otp.pledgeRequestId, "FAILED", "OTP_FAILED");
        const dp = collateralSamples.pledge();
        await p.requestPledge(dp);
        await fx.advance(p, dp.pledgeRequestId, "PENDING_DP_APPROVAL");
        await fx.advance(p, dp.pledgeRequestId, "REJECTED", "DP_REJECTED");
        const exp = collateralSamples.pledge();
        await p.requestPledge(exp);
        await fx.advance(p, exp.pledgeRequestId, "EXPIRED", "REQUEST_EXPIRED");
        for (const [r, s, why] of [
          [otp, "FAILED", "OTP_FAILED"],
          [dp, "REJECTED", "DP_REJECTED"],
          [exp, "EXPIRED", "REQUEST_EXPIRED"],
        ] as const) {
          const x = await p.pledgeStatus(r.pledgeRequestId);
          wellFormed(p, x);
          expect(x).toMatchObject({ state: s, reason: why });
        }
      },
    },
    {
      name: "keys a request: the same id and body is the same pledge, another body IPB-PORT-004",
      async run(p) {
        const req = collateralSamples.pledge();
        const a = await p.requestPledge(req);
        const b = await p.requestPledge(req);
        expect(b.pledgeRef).toBe(a.pledgeRef);
        expect(
          await refusal(
            p.requestPledge({ ...req, securities: [{ isin: COLLATERAL_ISINS[1], units: "1" }] }),
          ),
        ).toEqual({ code: "IPB-PORT-004", reason: "idempotency_conflict" });
      },
    },
    {
      name: "refuses a PAN in a body and a REGULATED call before anything is sent",
      async run(p) {
        expect(
          await refusal(p.requestPledge(collateralSamples.pledge({ agreementNo: "ABCPE1234F" }))),
        ).toEqual({ code: "IPB-PORT-003", reason: "personal_data" });
        expect(
          await refusal(p.requestPledge(collateralSamples.pledge(), { dataClass: "REGULATED" })),
        ).toEqual({ code: "IPB-PORT-003", reason: "data_class" });
        expect(await refusal(p.pledgeStatus(`plr_${uniq()}`))).toMatchObject({
          reason: "not_found",
        });
      },
    },
    {
      name: "states the account's holdings with the units pledged",
      method: "holdingsStatement",
      async run(p) {
        const pledgorAccount = account();
        await fx.seedHoldings(p, pledgorAccount, { [COLLATERAL_ISINS[0]]: "250" });
        const req = collateralSamples.pledge({ pledgorAccount });
        await p.requestPledge(req);
        for (const s of ["PENDING_DP_APPROVAL", "ACCEPTED", "CONFIRMED"] as const)
          await fx.advance(p, req.pledgeRequestId, s);
        const st = await p.holdingsStatement({ account: pledgorAccount, asOf: "2026-12-11" });
        expect(st.adapter).toBe(p.descriptor.adapter);
        expect(st.holdings).toEqual([
          { isin: COLLATERAL_ISINS[0], units: "250", pledgedUnits: "100" },
        ]);
        clean(st.holdings);
      },
    },
    {
      name: "states every pledge in force in the pledgee's name, by pledge and ISIN, and no other",
      method: "pledgeeStatement",
      async run(p) {
        if (!p.pledgeeStatement) return;
        const mine = pledgeeAccount();
        const theirs = pledgeeAccount();
        const at = async (
          to: readonly ("PENDING_DP_APPROVAL" | "ACCEPTED" | "CONFIRMED")[],
          o: Partial<PledgeRequest> = {},
        ) => {
          const req = collateralSamples.pledge({ pledgeeAccount: mine, ...o });
          await p.requestPledge(req);
          for (const s of to) await fx.advance(p, req.pledgeRequestId, s);
          return { req, ref: (await p.pledgeStatus(req.pledgeRequestId)).pledgeRef as string };
        };
        const full = ["PENDING_DP_APPROVAL", "ACCEPTED", "CONFIRMED"] as const;
        const two = await at(full, {
          securities: [
            { isin: COLLATERAL_ISINS[0], units: "100" },
            { isin: COLLATERAL_ISINS[1], units: "20.5" },
          ],
        });
        const closing = await at(full);
        await p.requestClosure(closing.ref, { requestId: `cls_${uniq()}` });
        const invoking = await at(full);
        await p.invokePledge(invoking.ref, { requestId: `inv_${uniq()}` });
        const closed = await at(full);
        await p.requestClosure(closed.ref, { requestId: `cls_${uniq()}` });
        await fx.advance(p, closed.req.pledgeRequestId, "CLOSED");
        await at(["PENDING_DP_APPROVAL", "ACCEPTED"]); // accepted, not yet in force
        const rejected = await at([]);
        await fx.advance(p, rejected.req.pledgeRequestId, "REJECTED", "DP_REJECTED");
        const other = await at(full, { pledgeeAccount: theirs });

        const asOf = today();
        const st = await p.pledgeeStatement({ pledgeeAccount: mine, asOf });
        expect(PledgeeStatementSchema.safeParse(st).success, JSON.stringify(st)).toBe(true);
        expect(st).toMatchObject({ pledgeeAccount: mine, asOf, adapter: p.descriptor.adapter });
        expect(st.statementRef).toMatch(/^[A-Za-z0-9_.:-]{3,128}$/);
        const row = (
          r: { req: PledgeRequest; ref: string },
          i: 0 | 1,
          units: string,
          state: string,
        ) =>
          expect.objectContaining({
            pledgeRef: r.ref,
            pledgorAccount: r.req.pledgorAccount,
            isin: COLLATERAL_ISINS[i],
            units,
            state,
          });
        expect(st.entries).toHaveLength(4);
        expect(st.entries).toEqual(
          expect.arrayContaining([
            row(two, 0, "100", "CONFIRMED"),
            row(two, 1, "20.5", "CONFIRMED"),
            row(closing, 0, "100", "CLOSURE_REQUESTED"),
            row(invoking, 0, "100", "INVOCATION_REQUESTED"),
          ]),
        );
        clean(st.entries.map((e) => ({ ...e, pledgorAccount: undefined })));
        // PR-FBX-978 (3): one loan's pledged lines, by its agreement number.
        expect(
          pledgedLinesOfAgreement(st, two.req.agreementNo).map((e) => [e.isin, e.units]),
        ).toEqual(
          expect.arrayContaining([
            [COLLATERAL_ISINS[0], "100"],
            [COLLATERAL_ISINS[1], "20.5"],
          ]),
        );
        expect(pledgedLinesOfAgreement(st, two.req.agreementNo)).toHaveLength(2);
        expect(pledgedLinesOfAgreement(st, closed.req.agreementNo)).toEqual([]);
        // Another pledgee's statement holds its own pledge only.
        const theirsSt = await p.pledgeeStatement({ pledgeeAccount: theirs, asOf });
        expect(theirsSt.entries.map((e) => e.pledgeRef)).toEqual([other.ref]);
        // A date before every one of these pledges states none of them.
        expect(
          (await p.pledgeeStatement({ pledgeeAccount: mine, asOf: "2026-12-11" })).entries,
        ).toEqual([]);
      },
    },
    {
      name: "refuses a pledgee statement after today, with a PAN or in a REGULATED call",
      method: "pledgeeStatement",
      async run(p) {
        if (!p.pledgeeStatement) return;
        const q = { pledgeeAccount: pledgeeAccount(), asOf: today() };
        expect(await refusal(p.pledgeeStatement({ ...q, asOf: future() }))).toEqual({
          code: "IPB-PORT-001",
          reason: "unsupported",
        });
        const pan = { ...q, note: "ABCPE1234F" } as unknown as PledgeeStatementQuery;
        expect(await refusal(p.pledgeeStatement(pan))).toEqual({
          code: "IPB-PORT-003",
          reason: "personal_data",
        });
        expect(await refusal(p.pledgeeStatement(q, { dataClass: "REGULATED" }))).toEqual({
          code: "IPB-PORT-003",
          reason: "data_class",
        });
      },
    },
  ];
}

export function lienRtaContractCases<P extends LienRtaPort>(
  fx: LienRtaFixtures<P>,
): Array<ContractCase<P>> {
  const wellFormed = (p: P, r: unknown) => {
    expect(LienRecordSchema.safeParse(r).success, JSON.stringify(r)).toBe(true);
    expect((r as { adapter: string }).adapter).toBe(p.descriptor.adapter);
    clean(r);
  };
  const marked = async (p: P) => {
    const req = collateralSamples.lien();
    const r = await p.markLien(req);
    wellFormed(p, r);
    expect(r.state).toBe("PENDING_INVESTOR_OTP");
    await fx.advance(p, req.lienRequestId, "MARKED");
    const m = await p.lienStatus(req.lienRequestId);
    expect(m.state).toBe("MARKED");
    return { req, ref: m.lienRef as string };
  };
  return [
    {
      name: "is IN and at most CONFIDENTIAL, the port's default",
      async run(p) {
        expect(p.descriptor.residency).toBe("IN");
        expect(p.descriptor.maxDataClass).toBe("CONFIDENTIAL");
        expect(portDefaultDataClass("LIEN_RTA")).toBe("CONFIDENTIAL");
      },
    },
    {
      name: "marks a lien and revokes it on zero dues",
      method: "revokeLien",
      async run(p) {
        const { req, ref } = await marked(p);
        const releaseRef = `rvk_${uniq()}`;
        const r = await p.revokeLien(ref, { requestId: releaseRef });
        expect(r.state).toBe("REVOCATION_REQUESTED");
        // PR-FBX-978 (1): the record echoes the lender's release reference.
        expect(r.lastAction).toEqual({ kind: "REVOCATION", requestId: releaseRef });
        await fx.advance(p, req.lienRequestId, "REVOKED");
        const revoked = await p.lienStatus(req.lienRequestId);
        expect(revoked.state).toBe("REVOKED");
        expect(revoked.lastAction).toEqual({ kind: "REVOCATION", requestId: releaseRef });
      },
    },
    {
      name: "invokes a lien by redemption, in part",
      method: "invokeByRedemption",
      async run(p) {
        const { req, ref } = await marked(p);
        const r = await p.invokeByRedemption(ref, {
          requestId: `red_${uniq()}`,
          units: [{ scheme_code: COLLATERAL_SCHEMES[0], units: "5" }],
        });
        expect(r.state).toBe("INVOCATION_REQUESTED");
        await fx.advance(p, req.lienRequestId, "REDEEMED");
        expect((await p.lienStatus(req.lienRequestId)).state).toBe("REDEEMED");
        expect(await refusal(p.revokeLien(ref, { requestId: `rvk_${uniq()}` }))).toMatchObject({
          reason: "invalid_state",
        });
      },
    },
    {
      name: "keys a lien request and refuses personal data and a REGULATED call",
      async run(p) {
        const req = collateralSamples.lien();
        const a = await p.markLien(req);
        expect((await p.markLien(req)).lienRef).toBe(a.lienRef);
        expect(await refusal(p.markLien({ ...req, agreementNo: `LAMF-${uniq()}` }))).toEqual({
          code: "IPB-PORT-004",
          reason: "idempotency_conflict",
        });
        expect(
          await refusal(p.markLien(collateralSamples.lien({ lieneeRef: "ABCPE1234F" }))),
        ).toEqual({ code: "IPB-PORT-003", reason: "personal_data" });
        expect(
          await refusal(p.markLien(collateralSamples.lien(), { dataClass: "REGULATED" })),
        ).toEqual({ code: "IPB-PORT-003", reason: "data_class" });
      },
    },
    {
      name: "states the folio with the units under lien",
      method: "statement",
      async run(p) {
        const folio = String(Math.floor(Math.random() * 1e9)).padStart(9, "2");
        await fx.seedFolio(p, folio, { [COLLATERAL_SCHEMES[0]]: "100.25" });
        const req = collateralSamples.lien({ folio });
        await p.markLien(req);
        await fx.advance(p, req.lienRequestId, "MARKED");
        const st = await p.statement({ folio, asOf: "2026-12-11" });
        expect(st.holdings).toEqual([
          { scheme_code: COLLATERAL_SCHEMES[0], units: "100.25", lienUnits: "10.5" },
        ]);
        expect(st.adapter).toBe(p.descriptor.adapter);
      },
    },
    {
      name: "states every lien in force in the lienee's name, by lien and scheme, and no other",
      method: "lieneeStatement",
      async run(p) {
        if (!p.lieneeStatement) return;
        const mine = `lender_${uniq()}`;
        const theirs = `lender_${uniq()}`;
        const at = async (marked: boolean, o: Partial<LienRequest> = {}) => {
          const req = collateralSamples.lien({ lieneeRef: mine, ...o });
          await p.markLien(req);
          if (marked) await fx.advance(p, req.lienRequestId, "MARKED");
          return { req, ref: (await p.lienStatus(req.lienRequestId)).lienRef as string };
        };
        const two = await at(true, {
          units: [
            { scheme_code: COLLATERAL_SCHEMES[0], units: "10.5" },
            { scheme_code: COLLATERAL_SCHEMES[1], units: "3" },
          ],
        });
        const revoking = await at(true);
        await p.revokeLien(revoking.ref, { requestId: `rvk_${uniq()}` });
        const redeeming = await at(true);
        await p.invokeByRedemption(redeeming.ref, {
          requestId: `red_${uniq()}`,
          units: [{ scheme_code: COLLATERAL_SCHEMES[0], units: "5" }],
        });
        const revoked = await at(true);
        await p.revokeLien(revoked.ref, { requestId: `rvk_${uniq()}` });
        await fx.advance(p, revoked.req.lienRequestId, "REVOKED");
        await at(false); // waiting for the investor's OTP
        const other = await at(true, { lieneeRef: theirs });

        const asOf = today();
        const st = await p.lieneeStatement({ lieneeRef: mine, asOf });
        expect(LieneeStatementSchema.safeParse(st).success, JSON.stringify(st)).toBe(true);
        expect(st).toMatchObject({ lieneeRef: mine, asOf, adapter: p.descriptor.adapter });
        expect(st.statementRef).toMatch(/^[A-Za-z0-9_.:-]{3,128}$/);
        const row = (
          r: { req: LienRequest; ref: string },
          i: 0 | 1,
          units: string,
          state: string,
        ) =>
          expect.objectContaining({
            lienRef: r.ref,
            folio: r.req.folio,
            scheme_code: COLLATERAL_SCHEMES[i],
            units,
            state,
          });
        expect(st.entries).toHaveLength(4);
        expect(st.entries).toEqual(
          expect.arrayContaining([
            row(two, 0, "10.5", "MARKED"),
            row(two, 1, "3", "MARKED"),
            row(revoking, 0, "10.5", "REVOCATION_REQUESTED"),
            row(redeeming, 0, "10.5", "INVOCATION_REQUESTED"),
          ]),
        );
        clean(st);
        // PR-FBX-978 (3): one loan's lines under lien, by its agreement number.
        expect(
          pledgedLinesOfAgreement(st, two.req.agreementNo)
            .map((e) => e.scheme_code)
            .sort(),
        ).toEqual([...COLLATERAL_SCHEMES].sort());
        expect(pledgedLinesOfAgreement(st, revoked.req.agreementNo)).toEqual([]);
        const theirsSt = await p.lieneeStatement({ lieneeRef: theirs, asOf });
        expect(theirsSt.entries.map((e) => e.lienRef)).toEqual([other.ref]);
        expect((await p.lieneeStatement({ lieneeRef: mine, asOf: "2026-12-11" })).entries).toEqual(
          [],
        );
      },
    },
    {
      name: "refuses a lienee statement after today, with a PAN or in a REGULATED call",
      method: "lieneeStatement",
      async run(p) {
        if (!p.lieneeStatement) return;
        const q: LieneeStatementQuery = { lieneeRef: `lender_${uniq()}`, asOf: today() };
        expect(await refusal(p.lieneeStatement({ ...q, asOf: future() }))).toEqual({
          code: "IPB-PORT-001",
          reason: "unsupported",
        });
        expect(await refusal(p.lieneeStatement({ ...q, lieneeRef: "ABCPE1234F" }))).toEqual({
          code: "IPB-PORT-003",
          reason: "personal_data",
        });
        expect(await refusal(p.lieneeStatement(q, { dataClass: "REGULATED" }))).toEqual({
          code: "IPB-PORT-003",
          reason: "data_class",
        });
      },
    },
  ];
}

export function priceFeedContractCases<P extends PriceFeedPort>(
  fx: PriceFeedFixtures<P>,
): Array<ContractCase<P>> {
  const KINDS: readonly PriceKind[] = ["EQUITY_BHAVCOPY", "MF_NAV", "BOND_VALUATION"];
  const priced = (kind: PriceKind, n: 1 | 2, base: string) =>
    kind === "MF_NAV"
      ? COLLATERAL_SCHEMES.slice(0, n).map((scheme_code, i) => ({
          scheme_code,
          price: `${base}${i}.1234`,
        }))
      : COLLATERAL_ISINS.slice(0, n).map((isin, i) => ({ isin, price: `${base}${i}.5` }));
  return [
    {
      name: "is IN and at most CONFIDENTIAL",
      async run(p) {
        expect(p.descriptor.residency).toBe("IN");
        expect(p.descriptor.maxDataClass).toBe("CONFIDENTIAL");
      },
    },
    {
      name: "answers the newest file on or before the date asked, with its hash and own date",
      method: "snapshot",
      async run(p) {
        for (const kind of fx.kinds) {
          await fx.seedFile(p, { kind, fileAsOf: "2026-12-10", prices: priced(kind, 1, "120") });
          await fx.seedFile(p, { kind, fileAsOf: "2026-12-11", prices: priced(kind, 2, "121") });
          // Monday 14 Dec: the weekend has no file, so Friday's is the newest.
          const s = await p.snapshot(kind, "2026-12-14");
          expect(PriceSnapshotSchema.safeParse(s).success, JSON.stringify(s)).toBe(true);
          expect(s).toMatchObject({ kind, asOf: "2026-12-14", fileAsOf: "2026-12-11" });
          expect(s.adapter).toBe(p.descriptor.adapter);
          expect(s.prices).toEqual(priced(kind, 2, "121"));
          expect(priceSnapshotAge(s, "2026-12-14")).toBe(1);
          // The same file has the same hash; an older date reads the older file.
          expect((await p.snapshot(kind, "2026-12-14")).sourceFileSha256).toBe(s.sourceFileSha256);
          const old = await p.snapshot(kind, "2026-12-10");
          expect(old.fileAsOf).toBe("2026-12-10");
          expect(old.prices).toEqual(priced(kind, 1, "120"));
          expect(old.sourceFileSha256).not.toBe(s.sourceFileSha256);
        }
      },
    },
    {
      name: "answers one date's exact file, never an older one carried forward (PR-FBX-978 (2))",
      method: "snapshot",
      async run(p) {
        for (const kind of fx.kinds) {
          await fx.seedFile(p, { kind, fileAsOf: "2026-12-11", prices: priced(kind, 2, "121") });
          const exact = await exactPriceSnapshot(p, kind, "2026-12-11");
          expect(exact).toMatchObject({ kind, asOf: "2026-12-11", fileAsOf: "2026-12-11" });
          // Monday has no file of its own: Friday's is not Monday's.
          expect(await refusal(exactPriceSnapshot(p, kind, "2026-12-14"))).toEqual({
            code: "IPB-PORT-001",
            reason: "not_found",
          });
          expect(await refusal(exactPriceSnapshot(p, kind, "2020-01-01"))).toEqual({
            code: "IPB-PORT-001",
            reason: "not_found",
          });
        }
      },
    },
    {
      name: "has no file before every file, refuses a kind it does not serve and a REGULATED call",
      async run(p) {
        const kind = fx.kinds[0]!;
        expect(await refusal(p.snapshot(kind, "2020-01-01"))).toEqual({
          code: "IPB-PORT-001",
          reason: "not_found",
        });
        expect(await refusal(p.snapshot(kind, "2026-12-11", { dataClass: "REGULATED" }))).toEqual({
          code: "IPB-PORT-003",
          reason: "data_class",
        });
        const other = KINDS.find((k) => !fx.kinds.includes(k));
        if (other)
          expect(await refusal(p.snapshot(other, "2026-12-11"))).toEqual({
            code: "IPB-PORT-001",
            reason: "unsupported",
          });
      },
    },
  ];
}

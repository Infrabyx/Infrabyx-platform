// Depository, registrar and price-file stubs (Finbyx PR-FBX-909, R1-D-433, ADR-0019), from the shapes
// the `cdsl-las`, `nsdl-epledge`, `mf-central`, `cams`, `kfintech`, `nse-bhavcopy`, `amfi-nav` and
// `bond-valuer` adapters document as stub-shaped [VERIFY]. The pledge and lien stubs keep their
// state in the platform's fakes and speak the vendor shape over HTTP, so the state machines are the
// fakes' own; the price stub serves seeded files as the exchange's CSV, AMFI's `;` report or the
// valuer's JSON. The pledgee's and lienee's statements (PR-FBX-928, R1-D-460) come from the fakes'
// own and carry a name field the adapters must drop. Proves adapter logic only; test data only.
import { FakeLienRta, FakePledgeDepository, type FakePriceFile } from "@infrabyx/fakes";
import type { LienState, PledgeRecord, LienRecord, PledgeState } from "@infrabyx/contracts/ports";
import { stubCredential, startStub, type StubReply, type VendorStub } from "./http.js";

const STATUS: Record<string, number> = {
  not_found: 404,
  not_cancellable: 409,
  invalid_state: 409,
  idempotency_conflict: 422,
  unsupported: 400,
};
const refused = (e: unknown): StubReply => {
  const reason = (e as { meta?: { reason?: string } }).meta?.reason ?? "error";
  const code = reason === "idempotency_conflict" ? "idempotency_key_reused" : reason;
  return { status: STATUS[reason] ?? 400, body: { code } };
};
const answer = async (status: number, f: () => Promise<unknown>): Promise<StubReply> => {
  try {
    return { status, body: await f() };
  } catch (e) {
    return refused(e);
  }
};

// ---- PLEDGE_DEP --------------------------------------------------------------------------------

export interface PledgeDepStub extends VendorStub {
  token: string;
  advance(pledgeRequestId: string, to: PledgeState, reason?: string): void;
  seedHoldings(account: string, holdings: Record<string, string>): void;
}

const pledgeOut = (r: PledgeRecord) => ({
  pledge_request_id: r.pledgeRequestId,
  psn: r.pledgeRef,
  status: r.state,
  securities: r.securities.map((s) => ({ isin: s.isin, quantity: s.units })),
  ...(r.reason ? { reason_code: r.reason } : {}),
  ...(r.lastAction
    ? { last_action: { kind: r.lastAction.kind, request_id: r.lastAction.requestId } }
    : {}),
  updated_at: r.updatedAt,
});
type VendorSecurity = { isin?: string; scheme_code?: string; quantity: string };
const pledgeSecurities = (l: VendorSecurity[]) =>
  l.map((s) => ({ isin: s.isin!, units: s.quantity }));

export async function startPledgeDepStub(): Promise<PledgeDepStub> {
  const token = stubCredential();
  const fake = new FakePledgeDepository();
  const stub = await startStub(async (r) => {
    if (r.headers.authorization !== `Bearer ${token}`)
      return { status: 401, body: { error: "unauthorized" } };
    if (r.method === "GET" && r.path === "/v1/health") return { status: 200, body: { ok: true } };
    if (r.method === "POST" && r.path === "/v1/pledges") {
      const b = r.json<Record<string, unknown>>();
      if (r.headers["idempotency-key"] !== b.pledge_request_id)
        return { status: 400, body: { code: "idempotency_key_missing" } };
      return answer(201, async () =>
        pledgeOut(
          await fake.requestPledge({
            pledgeRequestId: String(b.pledge_request_id),
            pledgorAccount: String(b.pledgor_bo_id),
            pledgeeAccount: String(b.pledgee_bo_id),
            agreementNo: String(b.agreement_no),
            securities: pledgeSecurities(b.securities as VendorSecurity[]),
            expiresAt: String(b.expires_at),
            ...(b.consent_ref ? { consentRef: String(b.consent_ref) } : {}),
          }),
        ),
      );
    }
    let m = /^\/v1\/pledges\/([^/]+)$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () =>
        pledgeOut(await fake.pledgeStatus(decodeURIComponent(m![1]!))),
      );
    m = /^\/v1\/pledges\/([^/]+)\/cancel$/.exec(r.path);
    if (r.method === "POST" && m)
      return answer(200, async () =>
        pledgeOut(await fake.cancelPledge(decodeURIComponent(m![1]!))),
      );
    m = /^\/v1\/pledges\/by-psn\/([^/]+)\/(closure|invocation)$/.exec(r.path);
    if (r.method === "POST" && m) {
      const key = r.headers["idempotency-key"];
      if (!key) return { status: 400, body: { code: "idempotency_key_missing" } };
      const b = r.json<{ securities?: VendorSecurity[] }>();
      const a = {
        requestId: key,
        ...(b.securities ? { securities: pledgeSecurities(b.securities) } : {}),
      };
      const ref = decodeURIComponent(m[1]!);
      return answer(200, async () =>
        pledgeOut(
          m![2] === "closure" ? await fake.requestClosure(ref, a) : await fake.invokePledge(ref, a),
        ),
      );
    }
    m = /^\/v1\/accounts\/([^/]+)\/holdings$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () => {
        const st = await fake.holdingsStatement({
          account: decodeURIComponent(m![1]!),
          asOf: r.query.get("as_of") ?? "",
        });
        return {
          // The stub adds a field the adapter must drop.
          holder_name: "stub",
          holdings: st.holdings.map((h) => ({
            isin: h.isin,
            quantity: h.units,
            pledged_quantity: h.pledgedUnits,
          })),
        };
      });
    m = /^\/v1\/pledgees\/([^/]+)\/statement$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () => {
        const st = await fake.pledgeeStatement({
          pledgeeAccount: decodeURIComponent(m![1]!),
          asOf: r.query.get("as_of") ?? "",
        });
        return {
          statement_ref: st.statementRef,
          pledges: st.entries.map((e) => ({
            psn: e.pledgeRef,
            ...(e.pledgeRequestId ? { pledge_request_id: e.pledgeRequestId } : {}),
            ...(e.agreementNo ? { agreement_no: e.agreementNo } : {}),
            pledgor_bo_id: e.pledgorAccount,
            // The stub adds a field the adapter must drop.
            pledgor_name: "stub",
            isin: e.isin,
            quantity: e.units,
            status: e.state,
          })),
        };
      });
    return { status: 404, body: { error: "no route" } };
  });
  return {
    ...stub,
    token,
    advance: (id, to, reason) => fake.advance(id, to, reason),
    seedHoldings: (a, h) => fake.seedHoldings(a, h),
  };
}

// ---- LIEN_RTA ----------------------------------------------------------------------------------

export interface LienRtaStub extends VendorStub {
  token: string;
  advance(lienRequestId: string, to: LienState, reason?: string): void;
  seedFolio(folio: string, units: Record<string, string>): void;
}

const lienOut = (r: LienRecord) => ({
  lien_request_id: r.lienRequestId,
  lien_ref: r.lienRef,
  status: r.state,
  units: r.units.map((s) => ({ scheme_code: s.scheme_code, quantity: s.units })),
  ...(r.reason ? { reason_code: r.reason } : {}),
  ...(r.lastAction
    ? { last_action: { kind: r.lastAction.kind, request_id: r.lastAction.requestId } }
    : {}),
  updated_at: r.updatedAt,
});
const lienUnits = (l: VendorSecurity[]) =>
  l.map((s) => ({ scheme_code: s.scheme_code!, units: s.quantity }));

export async function startLienRtaStub(): Promise<LienRtaStub> {
  const token = stubCredential();
  const fake = new FakeLienRta();
  const stub = await startStub(async (r) => {
    if (r.headers.authorization !== `Bearer ${token}`)
      return { status: 401, body: { error: "unauthorized" } };
    if (r.method === "GET" && r.path === "/v1/health") return { status: 200, body: { ok: true } };
    if (r.method === "POST" && r.path === "/v1/liens") {
      const b = r.json<Record<string, unknown>>();
      if (r.headers["idempotency-key"] !== b.lien_request_id)
        return { status: 400, body: { code: "idempotency_key_missing" } };
      return answer(201, async () =>
        lienOut(
          await fake.markLien({
            lienRequestId: String(b.lien_request_id),
            folio: String(b.folio_no),
            lieneeRef: String(b.lienee_ref),
            agreementNo: String(b.agreement_no),
            units: lienUnits(b.units as VendorSecurity[]),
            expiresAt: String(b.expires_at),
            ...(b.consent_ref ? { consentRef: String(b.consent_ref) } : {}),
          }),
        ),
      );
    }
    let m = /^\/v1\/liens\/([^/]+)$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () => lienOut(await fake.lienStatus(decodeURIComponent(m![1]!))));
    m = /^\/v1\/liens\/by-ref\/([^/]+)\/(revocation|redemption)$/.exec(r.path);
    if (r.method === "POST" && m) {
      const key = r.headers["idempotency-key"];
      if (!key) return { status: 400, body: { code: "idempotency_key_missing" } };
      const b = r.json<{ units?: VendorSecurity[] }>();
      const a = { requestId: key, ...(b.units ? { units: lienUnits(b.units) } : {}) };
      const ref = decodeURIComponent(m[1]!);
      return answer(200, async () =>
        lienOut(
          m![2] === "revocation"
            ? await fake.revokeLien(ref, a)
            : await fake.invokeByRedemption(ref, a),
        ),
      );
    }
    m = /^\/v1\/folios\/([^/]+)\/statement$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () => {
        const st = await fake.statement({
          folio: decodeURIComponent(m![1]!),
          asOf: r.query.get("as_of") ?? "",
        });
        return {
          investor_name: "stub",
          schemes: st.holdings.map((h) => ({
            scheme_code: h.scheme_code,
            quantity: h.units,
            lien_quantity: h.lienUnits,
          })),
        };
      });
    m = /^\/v1\/lienees\/([^/]+)\/statement$/.exec(r.path);
    if (r.method === "GET" && m)
      return answer(200, async () => {
        const st = await fake.lieneeStatement({
          lieneeRef: decodeURIComponent(m![1]!),
          asOf: r.query.get("as_of") ?? "",
        });
        return {
          statement_ref: st.statementRef,
          liens: st.entries.map((e) => ({
            lien_ref: e.lienRef,
            ...(e.lienRequestId ? { lien_request_id: e.lienRequestId } : {}),
            ...(e.agreementNo ? { agreement_no: e.agreementNo } : {}),
            folio_no: e.folio,
            investor_name: "stub",
            scheme_code: e.scheme_code,
            quantity: e.units,
            status: e.state,
          })),
        };
      });
    return { status: 404, body: { error: "no route" } };
  });
  return {
    ...stub,
    token,
    advance: (id, to, reason) => fake.advance(id, to, reason),
    seedFolio: (f, u) => fake.seedFolio(f, u),
  };
}

// ---- PRICE_FEED --------------------------------------------------------------------------------

export interface PriceFileStub extends VendorStub {
  token: string;
  seed(file: FakePriceFile): void;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isoOfDmy = (s: string) => {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
  if (!m) return "";
  return `${m[3]}-${String(MONTHS.indexOf(m[2]!) + 1).padStart(2, "0")}-${m[1]}`;
};
const dmy = (d: string) =>
  `${d.slice(8, 10)}-${MONTHS[Number(d.slice(5, 7)) - 1]}-${d.slice(0, 4)}`;

/** One stub for the three price adapters: each reads its own path. */
export async function startPriceFileStub(): Promise<PriceFileStub> {
  const token = stubCredential();
  const files = new Map<string, FakePriceFile>();
  const AMFI_HEAD =
    "Scheme Code;Scheme Name;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Repurchase Price;Sale Price;Date";
  const stub = await startStub((r) => {
    const m = /^\/content\/cm\/BhavCopy_NSE_CM_0_0_0_(\d{4})(\d{2})(\d{2})_F_0000\.csv$/.exec(
      r.path,
    );
    if (r.method === "GET" && m) {
      const f = files.get(`EQUITY_BHAVCOPY|${m[1]}-${m[2]}-${m[3]}`);
      if (!f) return { status: 404, body: "not found" };
      const rows = f.prices.flatMap((p) => [
        // A second series of the same ISIN, which the adapter must not take over EQ.
        `${f.fileAsOf},${p.isin},SYM,BE,1,${(Number(p.price) + 7).toFixed(2)}`,
        `${f.fileAsOf},${p.isin},SYM,EQ,1,${p.price}`,
      ]);
      return {
        status: 200,
        body: ["TradDt,ISIN,TckrSymb,SctySrs,OpnPric,ClsPric", ...rows].join("\n"),
      };
    }
    if (r.method === "GET" && r.path === "/DownloadNAVHistoryReport_Po.aspx") {
      const date = isoOfDmy(r.query.get("frmdt") ?? "");
      const f = files.get(`MF_NAV|${date}`);
      // AMFI answers 200 with the header alone for a date without NAVs.
      const rows = (f?.prices ?? []).map(
        (p) => `${p.scheme_code};Stub Scheme - Growth;INF000000000;;${p.price};;;${dmy(date)}`,
      );
      return {
        status: 200,
        body: [
          AMFI_HEAD,
          "",
          "Open Ended Schemes(Debt Scheme - Banking and PSU Fund)",
          "",
          "Stub Mutual Fund",
          "",
          ...rows,
          "",
          `999999;Old;;;N.A.;;;${dmy(date)}`,
        ].join("\r\n"),
      };
    }
    if (r.method === "GET" && r.path === "/v1/valuations") {
      if (r.headers.authorization !== `Bearer ${token}`)
        return { status: 401, body: { error: "unauthorized" } };
      const f = files.get(`BOND_VALUATION|${r.query.get("as_of") ?? ""}`);
      if (!f) return { status: 404, body: { code: "not_found" } };
      return { status: 200, body: { as_of: f.fileAsOf, items: f.prices } };
    }
    return { status: 404, body: { error: "no route" } };
  });
  return { ...stub, token, seed: (f) => void files.set(`${f.kind}|${f.fileAsOf}`, f) };
}

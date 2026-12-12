// PRICE_FEED adapters `nse-bhavcopy`, `amfi-nav` and `bond-valuer` (Finbyx PR-FBX-909, R1-D-433,
// ADR-0019): the daily price files a lender values collateral with, read over the egress client. No
// SDK. Each adapter fetches one file per date and walks back, a day at a time (at most
// `PRICE_FILE_LOOKBACK_DAYS`), to the newest file on or before the date asked; the snapshot carries
// the SHA-256 of the bytes read and the file's own date, and never a price that was not in the file.
// The exchange's bhavcopy and AMFI's NAV report are public files whose columns are read by their
// header names; their paths and the bond valuer's API are STUB-SHAPED, TO CONFIRM AGAINST THE LIVE
// SOURCE ([VERIFY]), each in one small mapping function:
// - `nse-bhavcopy`: `GET /content/cm/BhavCopy_NSE_CM_0_0_0_<YYYYMMDD>_F_0000.csv` (the live file is
//   zipped; unzipping is added when the source is proven), columns `TradDt`, `ISIN`, `ClsPric`,
//   `SctySrs` (series `EQ` preferred when an ISIN repeats);
// - `amfi-nav`: `GET /DownloadNAVHistoryReport_Po.aspx?frmdt=<DD-Mon-YYYY>&todt=<same>`, `;`-separated
//   with columns `Scheme Code`, `Net Asset Value`, `Date`; a row whose NAV is not a number is skipped;
// - `bond-valuer`: `GET /v1/valuations?as_of=<date>` with a bearer token, answered `{ as_of, items:
//   [{ isin, price }] }`.
// A missing file is 404. Off behind `int.price_feed.<adapter>.enabled` (default false) and `unproven`.
import { isinValid } from "@infrabyx/contracts/events";
import {
  PriceSnapshotSchema,
  preparePriceQuery,
  priceFeedRefusal,
  type AdapterDescriptor,
  type PortCall,
  type PortHealth,
  type PriceFeedPort,
  type PriceKind,
  type PriceSnapshot,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import { vendorError } from "../messaging/common.js";

const PORT = "PRICE_FEED";
const NSE_BHAVCOPY_ADAPTER = "nse-bhavcopy";
const AMFI_NAV_ADAPTER = "amfi-nav";
const BOND_VALUER_ADAPTER = "bond-valuer";
export type PriceFileAdapter =
  typeof NSE_BHAVCOPY_ADAPTER | typeof AMFI_NAV_ADAPTER | typeof BOND_VALUER_ADAPTER;
const HOST =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const PRICE = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How many calendar days an adapter walks back for the newest file (a long holiday run fits). */
export const PRICE_FILE_LOOKBACK_DAYS = 10;

export interface PriceFileOptions {
  /** `int.price_feed.<adapter>.enabled`, read on every call; off by default. */
  enabled: () => Promise<boolean> | boolean;
  /** `int.price_feed.<adapter>.host`, read on every call; empty refuses `adapter_unconfigured`. */
  host: () => Promise<string> | string;
  /** `secrets/<env>/price_feed/bond_valuer/token` for `bond-valuer`; the public files need none. */
  token?: () => Promise<string> | string;
  now?: () => Date;
  /** Tests only: the stub's base URL instead of `https://<host>`. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
}

interface PriceFileSpec {
  adapter: PriceFileAdapter;
  kind: PriceKind;
  flag: string;
  path(date: string): string;
  /** The file's prices and its own date, from the bytes read. */
  parse(res: EgressResponse, date: string): { fileAsOf: string; prices: PriceSnapshot["prices"] };
}

// ---- stub-shaped mappings (to confirm against the live sources) --------------------------------

const ymd = (d: string) => d.replaceAll("-", "");
const dmy = (d: string) =>
  `${d.slice(8, 10)}-${MONTHS[Number(d.slice(5, 7)) - 1]}-${d.slice(0, 4)}`;
const isoOfDmy = (s: string): string | undefined => {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) return undefined;
  const mo = MONTHS.findIndex((x) => x.toLowerCase() === m[2]!.toLowerCase());
  return mo < 0 ? undefined : `${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[1]}`;
};
const table = (text: string, sep: string) => {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const head = (lines[0] ?? "").split(sep).map((h) => h.trim());
  return { head, rows: lines.slice(1).map((l) => l.split(sep).map((c) => c.trim())) };
};
const col = (adapter: string, head: string[], name: string) => {
  const i = head.indexOf(name);
  if (i < 0) throw vendorError(PORT, adapter, 502, `a file without the ${name} column`);
  return i;
};

/** STUB-SHAPED [VERIFY]: the exchange's UDiFF bhavcopy (CSV), cut to ISIN and closing price. */
export function parseBhavcopy(
  text: string,
  date: string,
): { fileAsOf: string; prices: PriceSnapshot["prices"] } {
  const { head, rows } = table(text, ",");
  const [t, i, p, s] = ["TradDt", "ISIN", "ClsPric", "SctySrs"].map((n) =>
    col(NSE_BHAVCOPY_ADAPTER, head, n),
  ) as [number, number, number, number];
  const by = new Map<string, { price: string; eq: boolean }>();
  let fileAsOf = date;
  for (const r of rows) {
    const isin = r[i] ?? "";
    const price = r[p] ?? "";
    if (r[t]) fileAsOf = r[t]!;
    if (!isinValid(isin) || !PRICE.test(price)) continue;
    const eq = r[s] === "EQ";
    const prior = by.get(isin);
    if (!prior || (eq && !prior.eq)) by.set(isin, { price, eq });
  }
  return { fileAsOf, prices: [...by].map(([isin, v]) => ({ isin, price: v.price })) };
}

/** STUB-SHAPED [VERIFY]: AMFI's NAV report (`;`-separated), cut to scheme code and NAV of the date. */
export function parseAmfiNav(
  text: string,
  date: string,
): { fileAsOf: string; prices: PriceSnapshot["prices"] } {
  // The report interleaves fund-house and category lines; the header is the line naming the columns.
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes("Scheme Code") && l.includes(";"));
  if (start < 0) throw vendorError(PORT, AMFI_NAV_ADAPTER, 502, "a NAV file without its header");
  const { head, rows } = table(lines.slice(start).join("\n"), ";");
  const [c, n, d] = ["Scheme Code", "Net Asset Value", "Date"].map((x) =>
    col(AMFI_NAV_ADAPTER, head, x),
  ) as [number, number, number];
  const seen = new Set<string>();
  const prices: PriceSnapshot["prices"] = [];
  for (const r of rows) {
    const code = r[c] ?? "";
    const nav = r[n] ?? "";
    if (!/^[0-9]{3,8}$/.test(code) || !PRICE.test(nav) || isoOfDmy(r[d] ?? "") !== date) continue;
    if (seen.has(code)) continue;
    seen.add(code);
    prices.push({ scheme_code: code, price: nav });
  }
  return { fileAsOf: date, prices };
}

/** STUB-SHAPED [VERIFY]: the bond valuer's answer, cut to ISIN and price. */
export function parseBondValuation(
  body: unknown,
  date: string,
): { fileAsOf: string; prices: PriceSnapshot["prices"] } {
  const b = body as { as_of?: unknown; items?: unknown } | undefined;
  if (!Array.isArray(b?.items))
    throw vendorError(PORT, BOND_VALUER_ADAPTER, 502, "valuations without items");
  return {
    fileAsOf: typeof b.as_of === "string" ? b.as_of : date,
    prices: b.items
      .filter(
        (x: { isin?: unknown; price?: unknown }) =>
          typeof x.isin === "string" && typeof x.price === "string",
      )
      .map((x: { isin: string; price: string }) => ({ isin: x.isin, price: x.price })),
  };
}

const SPECS: Record<PriceFileAdapter, PriceFileSpec> = {
  [NSE_BHAVCOPY_ADAPTER]: {
    adapter: NSE_BHAVCOPY_ADAPTER,
    kind: "EQUITY_BHAVCOPY",
    flag: "int.price_feed.nse_bhavcopy",
    path: (d) => `/content/cm/BhavCopy_NSE_CM_0_0_0_${ymd(d)}_F_0000.csv`,
    parse: (res, d) => parseBhavcopy(res.text(), d),
  },
  [AMFI_NAV_ADAPTER]: {
    adapter: AMFI_NAV_ADAPTER,
    kind: "MF_NAV",
    flag: "int.price_feed.amfi_nav",
    path: (d) => `/DownloadNAVHistoryReport_Po.aspx?frmdt=${dmy(d)}&todt=${dmy(d)}`,
    parse: (res, d) => parseAmfiNav(res.text(), d),
  },
  [BOND_VALUER_ADAPTER]: {
    adapter: BOND_VALUER_ADAPTER,
    kind: "BOND_VALUATION",
    flag: "int.price_feed.bond_valuer",
    path: (d) => `/v1/valuations?as_of=${d}`,
    parse: (res, d) => {
      let body: unknown;
      try {
        body = res.json();
      } catch {
        throw vendorError(PORT, BOND_VALUER_ADAPTER, 502, "valuations that are not JSON");
      }
      return parseBondValuation(body, d);
    },
  },
};

const dayBefore = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
};

export class PriceFile implements PriceFeedPort {
  readonly descriptor: AdapterDescriptor;
  private readonly spec: PriceFileSpec;
  private readonly now: () => Date;
  private readonly egress = new Map<string, ReturnType<typeof createEgress>>();

  constructor(
    adapter: PriceFileAdapter,
    private readonly o: PriceFileOptions,
  ) {
    this.spec = SPECS[adapter];
    this.descriptor = { port: PORT, adapter, residency: "IN", maxDataClass: "CONFIDENTIAL" };
    this.now = o.now ?? (() => new Date());
  }

  private async target(): Promise<{ base: string; egress: ReturnType<typeof createEgress> }> {
    const { adapter, flag } = this.spec;
    if (!(await this.o.enabled()))
      throw priceFeedRefusal(
        "IPB-PORT-001",
        adapter,
        "adapter_disabled",
        `the ${adapter} adapter is off (${flag}.enabled)`,
      );
    const host = String(await this.o.host())
      .trim()
      .toLowerCase();
    if (!HOST.test(host))
      throw priceFeedRefusal(
        "IPB-PORT-001",
        adapter,
        "adapter_unconfigured",
        `no source host (${flag}.host)`,
      );
    let egress = this.egress.get(host);
    if (!egress) {
      egress = createEgress({
        port: PORT,
        adapter,
        allow: [host],
        retries: 2,
        timeoutMs: 20_000,
        // The NAV report is the largest public file (about 2 MiB a day).
        maxBytes: 32 * 1024 * 1024,
        ...(this.o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
      });
      this.egress.set(host, egress);
    }
    return { base: (this.o.baseUrl ?? `https://${host}`).replace(/\/$/, ""), egress };
  }

  async snapshot(kind: PriceKind, asOf: string, call?: PortCall): Promise<PriceSnapshot> {
    const { adapter } = this.spec;
    const q = preparePriceQuery(adapter, kind, asOf, call);
    if (q.kind !== this.spec.kind)
      throw priceFeedRefusal(
        "IPB-PORT-001",
        adapter,
        "unsupported",
        `${adapter} serves ${this.spec.kind} only`,
      );
    const { base, egress } = await this.target();
    const headers: Record<string, string> = { accept: "*/*" };
    if (this.o.token) headers.authorization = `Bearer ${await this.o.token()}`;
    let date = q.asOf;
    for (let i = 0; i < PRICE_FILE_LOOKBACK_DAYS; i++, date = dayBefore(date)) {
      const res = await egress(`${base}${this.spec.path(date)}`, { headers });
      if (res.status === 404) continue;
      if (res.status !== 200) throw vendorError(PORT, adapter, res.status, "price file read");
      const file = this.spec.parse(res, date);
      // An empty answer for a date (a holiday's NAV report) is no file.
      if (file.prices.length === 0) continue;
      const s = PriceSnapshotSchema.safeParse({
        kind: q.kind,
        asOf: q.asOf,
        fileAsOf: file.fileAsOf,
        sourceFileSha256: sha256Hex(res.body),
        fetchedAt: this.now().toISOString(),
        prices: file.prices,
        adapter,
      });
      if (!s.success)
        throw priceFeedRefusal("IPB-PORT-001", adapter, "file_invalid", s.error.message);
      return s.data;
    }
    throw priceFeedRefusal(
      "IPB-PORT-001",
      adapter,
      "not_found",
      `no ${q.kind} file in the ${PRICE_FILE_LOOKBACK_DAYS} days to ${q.asOf}`,
    );
  }

  /** Up when the adapter is on and configured; the sources publish no health endpoint. */
  async health(): Promise<PortHealth> {
    let status: PortHealth["status"] = "up";
    try {
      await this.target();
    } catch {
      status = "down";
    }
    return { status, latency_ms: 0, checked_at: this.now().toISOString() };
  }
}

/** `nse-bhavcopy`: the exchange's daily equity bhavcopy (public). */
export const createNseBhavcopy = (o: PriceFileOptions) => new PriceFile(NSE_BHAVCOPY_ADAPTER, o);
/** `amfi-nav`: AMFI's daily NAV report (public). */
export const createAmfiNav = (o: PriceFileOptions) => new PriceFile(AMFI_NAV_ADAPTER, o);
/** `bond-valuer`: a bond valuation agency's daily file (stub-shaped until one is chosen). */
export const createBondValuer = (o: PriceFileOptions) => new PriceFile(BOND_VALUER_ADAPTER, o);

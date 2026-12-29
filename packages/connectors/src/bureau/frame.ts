// The part of a BUREAU adapter that is the same for every credit information company (CIC), taken out
// of `cibil` (R1-D-759): on and off, our own pull id, one CIC only, the read-back, the scan and the
// store of the raw report, no PAN in a summary, and an event that is never trusted by itself.
//
// What differs is a `BureauDialect`: paths, field names, codes. Experian, Equifax and CRIF High Mark
// publish no interface document; a member gets it with its membership. This repository is public, so no
// such document, and nothing taken from one, may stand here. The member writes the dialect in its own
// private repository and hands it to `MemberBureau`; without one every call refuses `not_configured`.
import { PortError } from "@infrabyx/contracts/errors";
import type { AppEnv } from "@infrabyx/contracts/env";
import {
  BureauPullRequest,
  consentEcho,
  type AdapterDescriptor,
  type BureauReport,
  type BureauSummary,
  type ConsentArtefact,
  type CreditBureau,
  type CreditBureauPort,
  type EnquiryType,
  type FileScanPort,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import type { z } from "zod";
import { createEgress } from "../core/http.js";
import { warnWithoutScanner, writeScanned, type QuarantineRemoval } from "../core/scanned.js";
import { vendorError } from "../messaging/common.js";

const PORT = "BUREAU";
const PAN_LIKE = /[A-Z]{5}[0-9]{4}[A-Z]/;
const PULL_ID = /^bpl_[0-9A-HJKMNP-TV-Z]{26}$/;
const FORMAT = /^[a-z0-9.-]{1,40}$/;

/** What the adapter keeps for each pull, so that a pending one can be completed (the product's table). */
export interface BureauPullRecord {
  requestId: string;
  reportPrefix: string;
  consentRef: string;
  /** The product's own consent artefact, when the request carried one (PR-UDF-049). */
  consentArtefact?: ConsentArtefact;
  enquiry: EnquiryType;
  /** The CIC that was asked. Records from before R1-D-759 have none: they are CIBIL's. */
  bureau?: CreditBureau;
}

/** One call to the CIC. The path is appended to the dialect's host, or to the test's address. */
export interface BureauCall {
  method: "GET" | "POST";
  path: string;
  contentType?: string;
  body?: string;
}

/** A CIC's answer, read by its dialect. */
export interface BureauAnswer {
  requestId: string;
  /** Our pull id as the CIC gives it back; absent where it gives none back. */
  pullId?: string | undefined;
  state: BureauReport["state"];
  /** The report's format and version in small letters, such as `cibil-cir-4.0`. */
  formatVersion: string;
  /**
   * What is wrong with an answer that still names its request, such as a state that nobody knows. The
   * pull is recorded, because the CIC has made its enquiry, and then the call fails with these words.
   * They must hold nothing about the person.
   */
  problem?: string;
  /** The raw report as the CIC sent it, for `ready` only. */
  report?: { bytes: Uint8Array; contentType: string; extension: string };
  /** The port's summary of that report; amounts in integer paise. */
  summary?: (now: Date) => BureauSummary;
}

/**
 * How one CIC speaks. Everything in it comes from that CIC's own document. A dialect throws a
 * `vendorError` (or any error) for an answer without its request id, and sets `problem` for any other
 * answer that it does not know; it never fills a gap with a guess.
 */
export interface BureauDialect {
  bureau: CreditBureau;
  /** The one host that is called; HTTPS only. It must be in India. */
  host: string;
  /** Sign-in headers, read on each call from the SECRETS port, never kept. */
  headers: () => Promise<Record<string, string>> | Record<string, string>;
  /** The enquiry. `pullId` goes along as the member's own reference; the consent never does. */
  pull(req: z.output<typeof BureauPullRequest>, pullId: string): BureauCall;
  readBack(requestId: string): BureauCall;
  answer(body: Uint8Array): BureauAnswer;
  /** The pull that an event names; `undefined` for anything else. */
  eventPullId(body: Uint8Array): string | undefined;
  /** A call that asks for nobody and leaves no enquiry, to show that the sign-in works. */
  probe: BureauCall;
}

export interface BureauFrameOptions {
  storage: StoragePort;
  /**
   * FILE_SCAN (PR-FBX-57, R1-D-302): every report is scanned before it is `ready`. Optional in 1.x;
   * without it every completed pull refuses `IPB-SEC-015` (`scan_required`); required in 2.0.0.
   */
  scan?: FileScanPort;
  /**
   * The unit of work that deletes each promoted file's quarantined copy with its audit entry once
   * the promoted copy reads back with the scanned SHA-256 (owner answer #216, R1-D-309). Without it
   * the quarantined copy is kept and the constructor warns outside `local` and `test`.
   */
  removal?: QuarantineRemoval;
  /** `APP_ENV`: outside `local` and `test`, a missing `scan` is warned about at construction. */
  appEnv?: AppEnv;
  /** Where that warning goes (default `process.emitWarning`). */
  warn?: (message: string) => void;
  /** The product's pull records (a table in its bureau schema); keyed by our pull id. */
  pulls: {
    get(pullId: string): Promise<BureauPullRecord | undefined>;
    set(pullId: string, rec: BureauPullRecord): Promise<void>;
  };
  /** `int.bureau.<cic>.enabled`, read on every call. */
  enabled: () => Promise<boolean> | boolean;
  /** For a CIC that asks for a client certificate: a `fetch` that shows it (`partner-mtls`). */
  fetchImpl?: typeof fetch;
  /** Tests only: the stub. */
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
  now?: () => Date;
}

/** Days past due to the port's bucket. */
export function dpdBucket(days: number): "0" | "1-30" | "31-60" | "61-90" | "91-180" | "180+" {
  if (!Number.isFinite(days) || days <= 0) return "0";
  if (days <= 30) return "1-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  if (days <= 180) return "91-180";
  return "180+";
}

/** How many of these days (YYYY-MM-DD) lie within 30, 90 and 365 days before `now`. */
export function enquiryCounts(days: readonly string[], now: Date): BureauSummary["enquiries"] {
  const ages = days.map((d) => (now.getTime() - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
  const within = (n: number) => ages.filter((a) => a >= -1 && a <= n).length;
  return { last30d: within(30), last90d: within(90), last365d: within(365) };
}

/** One CIC behind the port, for a dialect. `name` is how messages call it. */
export abstract class BureauFrame implements CreditBureauPort {
  abstract readonly descriptor: AdapterDescriptor;
  private readonly egress;
  private readonly base: string;
  private readonly now: () => Date;

  protected constructor(
    private readonly f: {
      adapter: string;
      name: string;
      bureau: CreditBureau;
      dialect: BureauDialect | undefined;
    },
    private readonly fo: BureauFrameOptions,
  ) {
    if (f.dialect && f.dialect.bureau !== f.bureau)
      throw new RangeError(`the dialect is for ${f.dialect.bureau}, not for ${f.bureau}`);
    const host = f.dialect?.host ?? "";
    if (f.dialect && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host))
      throw new RangeError("a dialect names one host, without a scheme, a port or a wildcard");
    this.base = (fo.baseUrl ?? `https://${host}`).replace(/\/$/, "");
    this.now = fo.now ?? (() => new Date());
    warnWithoutScanner({ port: PORT, adapter: f.adapter, ...fo });
    this.egress = createEgress({
      port: PORT,
      adapter: f.adapter,
      allow: f.dialect ? [host] : [],
      retries: 1,
      timeoutMs: 20_000,
      maxBytes: 8 * 1024 * 1024,
      ...(fo.fetchImpl ? { fetchImpl: fo.fetchImpl } : {}),
      ...(fo.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private refused(detail: string, reason: string): PortError {
    return new PortError("IPB-PORT-001", PORT, {
      adapter: this.f.adapter,
      detail,
      meta: { reason, definite: true },
    });
  }

  private fault(status: number, detail: string) {
    return vendorError(PORT, this.f.adapter, status, detail);
  }

  /** On, and able to speak to the CIC at all. */
  private async dialect(): Promise<BureauDialect> {
    if (!(await this.fo.enabled()))
      throw this.refused(
        `the ${this.f.name} adapter is off (int.bureau.${this.f.bureau}.enabled)`,
        "adapter_disabled",
      );
    if (!this.f.dialect)
      throw this.refused(
        `${this.f.name} needs the member's own dialect, written from the document ${this.f.name} gives its members`,
        "not_configured",
      );
    return this.f.dialect;
  }

  private async send(d: BureauDialect, c: BureauCall) {
    if (!c.path.startsWith("/") || c.path.startsWith("//"))
      throw this.refused("a dialect names a path on its own host", "invalid_request");
    return this.egress(`${this.base}${c.path}`, {
      method: c.method,
      headers: {
        accept: c.contentType ?? "application/json",
        "content-type": c.contentType ?? "application/json",
        ...(await d.headers()),
      },
      ...(c.body !== undefined ? { body: c.body } : {}),
    });
  }

  /** The CIC's answer as the port's result; a ready report is written to STORAGE first. */
  private async result(
    pullId: string,
    rec: BureauPullRecord,
    a: BureauAnswer,
  ): Promise<BureauReport> {
    if (a.requestId !== rec.requestId || (a.pullId !== undefined && a.pullId !== pullId))
      throw this.fault(502, `${this.f.name} answered for another request`);
    if (a.problem) throw this.fault(502, a.problem);
    if (!FORMAT.test(a.formatVersion))
      throw this.fault(502, `${this.f.name} named an unreadable format`);
    const base = {
      vendorRef: rec.requestId,
      adapter: this.f.adapter,
      formatVersion: a.formatVersion,
      checkedAt: this.now().toISOString(),
      bureau: this.f.bureau,
      enquiry: rec.enquiry,
      pullId,
      // The consent as the request named it (PR-UDF-049); never sent to the CIC.
      ...consentEcho(rec),
    };
    if (a.state !== "ready") return { ...base, state: a.state };
    if (!a.report || !a.summary) throw this.fault(502, `${this.f.name} answered without a report`);
    const summary = a.summary(this.now());
    if (PAN_LIKE.test(JSON.stringify(summary)))
      throw this.fault(502, "the summary carried a PAN-like value");
    // The key is the pull's ULID (IPB-01-27), so a re-read writes the same object; it is written
    // only once the report scans CLEAN (PR-FBX-57).
    const report = await writeScanned(
      {
        port: PORT,
        adapter: this.f.adapter,
        storage: this.fo.storage,
        scan: this.fo.scan,
        removal: this.fo.removal,
      },
      {
        key: `${rec.reportPrefix}${pullId.slice(4)}.${a.report.extension}`,
        bytes: a.report.bytes,
        contentType: a.report.contentType,
        bucketClass: "REGULATED",
      },
    );
    return { ...base, state: "ready", report, summary };
  }

  async pull(
    raw: Parameters<CreditBureauPort["pull"]>[0],
    _call?: PortCall,
  ): Promise<BureauReport> {
    const r = BureauPullRequest.parse(raw);
    if (r.bureau !== this.f.bureau)
      throw this.refused(
        `${this.f.adapter} serves ${this.f.name} only, not ${r.bureau}`,
        "unsupported_bureau",
      );
    const d = await this.dialect();
    const pullId = newId("bpl");
    const res = await this.send(d, d.pull(r, pullId));
    if (res.status === 400 || res.status === 422)
      throw this.refused(`${this.f.name} refused the request`, "invalid_request");
    if (res.status !== 200 && res.status !== 202)
      throw this.fault(res.status, `${this.f.name} report API`);
    const a = d.answer(res.body);
    if (!a.requestId || (a.pullId !== undefined && a.pullId !== pullId))
      throw this.fault(502, `${this.f.name} answer without its request id`);
    const rec: BureauPullRecord = {
      requestId: a.requestId,
      reportPrefix: r.reportPrefix,
      ...consentEcho(r),
      enquiry: r.enquiry,
      bureau: this.f.bureau,
    };
    await this.fo.pulls.set(pullId, rec);
    return this.result(pullId, rec, a);
  }

  async status(pullId: string, _call?: PortCall): Promise<BureauReport> {
    const d = await this.dialect();
    const rec = await this.fo.pulls.get(pullId);
    // One table may hold the pulls of several CICs: another one's request is not asked for here.
    if (!rec || (rec.bureau ?? "cibil") !== this.f.bureau)
      throw this.refused("no such pull", "unknown_pull");
    const res = await this.send(d, d.readBack(rec.requestId));
    if (res.status === 404)
      throw this.refused(`${this.f.name} does not know the request`, "unknown_pull");
    if (res.status !== 200) throw this.fault(res.status, `${this.f.name} report read-back`);
    return this.result(pullId, rec, d.answer(res.body));
  }

  /** The event only names a pull; its state is read back from the CIC. */
  async handleWebhook(
    rawBody: Uint8Array,
    _headers: Readonly<Record<string, string>> = {},
  ): Promise<BureauReport> {
    const pullId = this.f.dialect?.eventPullId(rawBody);
    if (this.f.dialect && (!pullId || !PULL_ID.test(pullId)))
      throw this.refused("the event names no pull", "malformed");
    return this.status(pullId ?? "");
  }

  async health(): Promise<PortHealth> {
    const started = performance.now();
    let status: PortHealth["status"] = "up";
    try {
      const d = await this.dialect();
      // A refusal of the empty request proves the credentials and the route; 401, 403 and 5xx are down.
      const res = await this.send(d, d.probe);
      if (res.status >= 500 || res.status === 401 || res.status === 403) status = "down";
    } catch {
      status = "down";
    }
    return {
      status,
      latency_ms: Math.round(performance.now() - started),
      checked_at: this.now().toISOString(),
    };
  }
}

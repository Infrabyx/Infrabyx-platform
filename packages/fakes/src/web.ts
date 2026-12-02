// Fakes and fixtures for the PL5 website ports (PL5 plan §8): CONSENT, CRM, HR, SUPPORT, BACKLOG,
// TRUST, BILLING (catalogue), TAG_MANAGER, ANALYTICS, EGRESS, CLAIMS, LAW_REGISTER and MEDIA. Every fake
// records what it received so tests can assert minimisation; none calls a network. The fixture
// catalogue carries no real price (the repository is public) and the fixture trust feed no real
// certificate: only a sub-processor list and an accessibility statement.
// Fakes and fixtures for the PL5 website ports (PL5 plan §8): CONSENT, CRM, HR, SUPPORT, BACKLOG,
// TRUST, BILLING (catalogue), TAG_MANAGER, ANALYTICS, EGRESS, CLAIMS, LAW_REGISTER and MEDIA. Every fake
// records what it received so tests can assert minimisation; none calls a network. The fixture
// catalogue carries no real price (the repository is public) and the fixture trust feed no real
// certificate: only a sub-processor list and an accessibility statement.
import type {
  AdapterDescriptor,
  AnalyticsPort,
  ApplicationInput,
  BacklogPort,
  BillingCataloguePort,
  Catalogue,
  ClaimsPort,
  ConsentChoice,
  ConsentPort,
  ConsentReceipt,
  ConsentRecordInput,
  ConsentState,
  CrmPort,
  EgressPort,
  FeedbackStatus,
  GatedScript,
  HrPort,
  LawRegisterPort,
  LeadInput,
  MediaPort,
  MediaReencodeRequest,
  MediaRendition,
  PortCall,
  PortHealth,
  PrincipalPurposeConsent,
  SupportPort,
  TagManagerPort,
  TicketInput,
  TrustPort,
  VadDocument,
} from "@infrabyx/contracts/ports";
import {
  ConsentRecordInput as ConsentRecordSchema,
  MEDIA_FORMAT_MIME,
  renditionWidths,
} from "@infrabyx/contracts/ports";
import { PortError } from "@infrabyx/contracts/errors";
import { newId, sha256Hex } from "@infrabyx/crypto";

const up = async (): Promise<PortHealth> => ({
  status: "up",
  latency_ms: 0,
  checked_at: new Date().toISOString(),
});
const desc = (port: string, adapter: string): AdapterDescriptor => ({
  port,
  adapter,
  residency: "IN",
  maxDataClass: "CONFIDENTIAL",
});

/** A purpose-consent record the fake holds beside its ledger records (PR-LDC-14; R1-D-72). */
export interface FakePurposeConsent {
  tenantId: string;
  principalRef: string;
  purpose: string;
  granted: boolean;
  /** `<noticeId>@<version>` shown; null for a withdrawal. */
  shown?: string | null;
  noticeSha256?: string | null;
  platformNotice?: boolean;
}

/** The tenant a fake call runs in when the call names none (the site visitors' tenant). */
const FAKE_DEFAULT_TENANT = "tnt_platform";

/** In-memory consent ledger: append-only, like the PostgreSQL adapter in `@infrabyx/consent`. */
export class FakeConsentLedger implements ConsentPort {
  readonly descriptor = desc("CONSENT", "fake");
  readonly records: (ConsentRecordInput & ConsentReceipt & { tenantId: string })[] = [];
  /** Purpose-consent records (`PurposeConsents` in `@infrabyx/consent`), added by tests. */
  readonly purposeRecords: (FakePurposeConsent & ConsentReceipt)[] = [];
  health = up;
  async recordConsent(input: ConsentRecordInput, call?: PortCall): Promise<ConsentReceipt> {
    const parsed = ConsentRecordSchema.parse(input);
    const receipt = { receiptId: newId("cns"), recordedAt: new Date().toISOString() };
    this.records.push({ ...parsed, ...receipt, tenantId: call?.tenantId ?? FAKE_DEFAULT_TENANT });
    return receipt;
  }
  /** Add a purpose-consent grant or withdrawal, as `PurposeConsents` would record it. */
  recordPurposeConsent(r: FakePurposeConsent): ConsentReceipt {
    const receipt = { receiptId: newId("cpr"), recordedAt: new Date().toISOString() };
    this.purposeRecords.push({ ...r, ...receipt });
    return receipt;
  }
  /** The latest record per purpose for a principal, in the call's tenant only (R1-D-72). */
  async latestByPrincipal(
    principalRef: string,
    call?: PortCall,
  ): Promise<PrincipalPurposeConsent[]> {
    const tenantId = call?.tenantId ?? FAKE_DEFAULT_TENANT;
    const latest = new Map<string, PrincipalPurposeConsent>();
    // Records are appended in time order, so the last one seen per purpose is the latest.
    for (const r of this.records)
      if (r.tenantId === tenantId && r.principalRef === principalRef)
        for (const purpose of r.purposes ?? [])
          latest.set(purpose, {
            purpose,
            granted: true,
            receiptId: r.receiptId,
            recordedAt: r.recordedAt,
            shown: `${r.textKey}@${r.textVersion}`,
            noticeSha256: null,
            platformNotice: false,
          });
    for (const r of this.purposeRecords)
      if (r.tenantId === tenantId && r.principalRef === principalRef)
        latest.set(r.purpose, {
          purpose: r.purpose,
          granted: r.granted,
          receiptId: r.receiptId,
          recordedAt: r.recordedAt,
          shown: r.granted ? (r.shown ?? null) : null,
          noticeSha256: r.granted ? (r.noticeSha256 ?? null) : null,
          platformNotice: r.granted ? (r.platformNotice ?? false) : false,
        });
    return [...latest.values()].sort((a, b) =>
      a.purpose < b.purpose ? -1 : a.purpose > b.purpose ? 1 : 0,
    );
  }
  async getConsent(cid: string): Promise<ConsentState | null> {
    const last = [...this.records].reverse().find((r) => r.cid === cid && r.choice);
    if (!last?.choice) return null;
    return {
      receiptId: last.receiptId,
      choice: last.choice as ConsentChoice,
      textVersion: last.textVersion,
      region: last.region,
      gpc: last.gpc,
      recordedAt: last.recordedAt,
    };
  }
}

/** CRM fixture: keeps the leads it was given (the platform itself never stores field values). */
export class FakeCrm implements CrmPort {
  readonly descriptor = desc("CRM", "fixture");
  readonly leads: (LeadInput & { leadId: string })[] = [];
  /** Set to make the next call fail, to test that nothing is kept on failure. */
  failNext = false;
  health = up;
  async upsertLead(input: LeadInput): Promise<{ leadId: string }> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("CRM unavailable (fixture)");
    }
    const leadId = `lead_${this.leads.length + 1}`;
    this.leads.push({ ...input, leadId });
    return { leadId };
  }
}

export class FakeHr implements HrPort {
  readonly descriptor = desc("HR", "fixture");
  readonly applications: (ApplicationInput & { applicationId: string })[] = [];
  health = up;
  async createApplication(input: ApplicationInput): Promise<{ applicationId: string }> {
    const applicationId = `app_${this.applications.length + 1}`;
    this.applications.push({ ...input, applicationId });
    return { applicationId };
  }
}

/** SUPPORT and BACKLOG fixture with a settable status per reference (the OH status loop). */
export class FakeOhDesk implements SupportPort, BacklogPort {
  readonly descriptor = desc("SUPPORT", "fixture");
  readonly tickets: (TicketInput & { ref: string })[] = [];
  readonly statuses = new Map<string, FeedbackStatus>();
  health = up;
  async createTicket(input: TicketInput): Promise<{ ref: string }> {
    const ref = `OH-${String(this.tickets.length + 1).padStart(5, "0")}`;
    this.tickets.push({ ...input, ref });
    this.statuses.set(ref, "RECEIVED");
    return { ref };
  }
  async createIdea(input: Omit<TicketInput, "kind"> & { kind: string }): Promise<{ ref: string }> {
    return this.createTicket({ ...(input as TicketInput), kind: "support" });
  }
  async getStatus(ref: string): Promise<FeedbackStatus> {
    return this.statuses.get(ref) ?? "RECEIVED";
  }
}

const fixtureDoc = (
  o: Partial<VadDocument> & Pick<VadDocument, "vad_id" | "title">,
): VadDocument => ({
  category: "STATEMENT",
  cadence: "EVENT",
  valid_from: "2026-10-01",
  valid_until: null,
  version: 1,
  storage_ref: `assurance/fixture/${o.vad_id}.pdf`,
  sha256: sha256Hex(`fixture:${o.vad_id}`),
  visibility: "PUBLIC",
  publication_targets: ["OH"],
  nda_required: false,
  summary: "",
  state: "PUBLISHED",
  ...o,
});

const PRODUCT_TARGET = /^[A-Z]{2,8}$/;

/**
 * The fixture trust feed: no certification is claimed, because none is held. With `product`
 * (a publication target code, `OH`, `EQ`, …), each document also targets that product, so the
 * product's `TrustMirror` shows them (EquatorCl PR-EQ-009; R1-D-386).
 */
export function fixtureTrustDocuments(product?: string): VadDocument[] {
  if (product !== undefined && !PRODUCT_TARGET.test(product))
    throw new TypeError(`fixtureTrustDocuments: ${JSON.stringify(product)} is not a target code`);
  const targets = product && product !== "OH" ? ["OH", product] : ["OH"];
  return [
    fixtureDoc({
      publication_targets: [...targets],
      vad_id: "vad_01JB00000000000000000SUBP1",
      title: "Sub-processor list",
      summary: "The organisations that process data on our behalf, their purpose and location.",
    }),
    fixtureDoc({
      publication_targets: [...targets],
      vad_id: "vad_01JB00000000000000000A11Y1",
      title: "Accessibility statement",
      category: "ACCESSIBILITY_STATEMENT",
      summary: "How we test against WCAG 2.2 AA and the known issues we are fixing.",
    }),
    fixtureDoc({
      publication_targets: [...targets],
      vad_id: "vad_01JB00000000000000000SOC21",
      title: "SOC 2 Type II report",
      category: "AUDIT_REPORT",
      visibility: "GATED_NDA",
      nda_required: true,
      summary: "Fixture of a gated document; never shown on the public Trust Centre.",
    }),
  ];
}

export class FakeTrustFeed implements TrustPort {
  readonly descriptor = desc("TRUST", "fixture");
  docs: VadDocument[];
  reachable = true;
  /**
   * `new FakeTrustFeed()` serves the fixtures as they are; `{ product }` adds that product as a
   * target of each (PR-EQ-009); an array (or `{ docs }`) serves those documents.
   */
  constructor(o: VadDocument[] | { product?: string; docs?: VadDocument[] } = {}) {
    this.docs = Array.isArray(o) ? o : (o.docs ?? fixtureTrustDocuments(o.product));
  }
  health = up;
  async listDocuments(): Promise<VadDocument[]> {
    if (!this.reachable) throw new Error("OH unreachable (fixture)");
    return structuredClone(this.docs);
  }
  async fileUrl(vadId: string): Promise<{ url: string; sha256: string; expiresAt: string }> {
    if (!this.reachable) throw new Error("OH unreachable (fixture)");
    const d = this.docs.find((x) => x.vad_id === vadId);
    if (!d) throw new Error(`unknown ${vadId}`);
    return {
      url: `https://assurance.example.org/${d.storage_ref}?sig=fixture`,
      sha256: d.sha256,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    };
  }
  async publicationDigest(): Promise<string> {
    return sha256Hex(
      this.docs
        .map((d) => `${d.vad_id}:${d.version}:${d.state}:${d.sha256}`)
        .sort()
        .join("\n"),
    );
  }
}

/** A catalogue with made-up plans and round placeholder amounts; never a real price. */
export function fixtureCatalogue(product = "OH"): Catalogue {
  const plans = [
    {
      plan_key: "fixture_basic",
      name: "Fixture Basic",
      features: ["fixture.feature_a"],
      prices: [
        {
          currency: "INR",
          amount_minor: 100_00,
          period: "month" as const,
          gst_rate_bp: 1800,
          tax_inclusive: false,
        },
      ],
      trial_days: null,
    },
    {
      plan_key: "fixture_plus",
      name: "Fixture Plus",
      features: ["fixture.feature_a", "fixture.feature_b"],
      prices: [
        {
          currency: "INR",
          amount_minor: 200_00,
          period: "month" as const,
          gst_rate_bp: 1800,
          tax_inclusive: false,
        },
      ],
      trial_days: 14,
    },
  ];
  return {
    product,
    brand_pack_id: null,
    catalogue_version: "fixture-1",
    catalogue_hash: sha256Hex(JSON.stringify(plans)),
    plans,
    coupons: [],
    fetched_at: new Date().toISOString(),
  };
}

export class FakeCatalogue implements BillingCataloguePort {
  readonly descriptor = desc("BILLING", "fixture");
  catalogue: Catalogue | null;
  calls = 0;
  constructor(c: Catalogue | null = fixtureCatalogue()) {
    this.catalogue = c;
  }
  health = up;
  async getCatalogue(): Promise<Catalogue> {
    this.calls++;
    if (!this.catalogue) throw new Error("catalogue unavailable (fixture)");
    return structuredClone(this.catalogue);
  }
}

/** The launch adapters (OWN-09): nothing to load, nothing tracked. */
export class NoneTagManager implements TagManagerPort {
  readonly descriptor = desc("TAG_MANAGER", "none");
  health = up;
  scripts(): GatedScript[] {
    return [];
  }
}

export class NoneAnalytics implements AnalyticsPort {
  readonly descriptor = desc("ANALYTICS", "none");
  health = up;
  async track(): Promise<void> {}
}

/**
 * MEDIA fixture (#53): reads PNG headers only and returns labelled placeholder bytes for each
 * rendition, so CMS and brand tests run without an image library. The real adapters are proven by
 * the MEDIA contract suite in `@infrabyx/connectors`.
 */
export class FakeMedia implements MediaPort {
  readonly descriptor = desc("MEDIA", "fixture");
  readonly calls: string[] = [];
  health = up;
  private dims(bytes: Uint8Array, mime: string): [number, number] {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (mime !== "image/png" || bytes.length < 24 || bytes[1] !== 0x50)
      throw new PortError("IPB-SEC-014", "MEDIA", { adapter: "fixture" });
    return [v.getUint32(16), v.getUint32(20)];
  }
  async probe(bytes: Uint8Array, mime: string) {
    const [width, height] = this.dims(bytes, mime);
    return { format: "png" as const, width, height };
  }
  async reencode(req: MediaReencodeRequest): Promise<MediaRendition[]> {
    const [w, h] = this.dims(req.bytes, req.mime);
    this.calls.push(`reencode ${w}x${h}`);
    return req.formats.flatMap((format) =>
      renditionWidths(w, req.widths).map((width) => ({
        format,
        mime: MEDIA_FORMAT_MIME[format],
        width,
        height: Math.round((width * h) / w),
        bytes: new TextEncoder().encode(`${format}:${width}`),
      })),
    );
  }
  async rasteriseSvg(_svg: string, sizes: readonly number[]): Promise<MediaRendition[]> {
    this.calls.push(`rasterise ${sizes.join(",")}`);
    return sizes.map((n) => ({
      format: "png",
      mime: "image/png",
      width: n,
      height: n,
      bytes: new TextEncoder().encode(`png:${n}`),
    }));
  }
}

/** Egress fixture: serves canned responses for allow-listed URLs only. */
export class FakeEgress implements EgressPort {
  readonly descriptor = desc("EGRESS", "fixture");
  readonly requested: string[] = [];
  constructor(private readonly responses: Record<string, string> = {}) {}
  health = up;
  async fetch(url: string) {
    this.requested.push(url);
    const body = this.responses[url];
    if (body === undefined) throw new Error(`not allow-listed (fixture): ${url}`);
    return { status: 200, contentType: "application/json", body: new TextEncoder().encode(body) };
  }
}

/** Claims gate fixture: blocks any text containing one of the given phrases. */
export class FakeClaimsGate implements ClaimsPort {
  readonly descriptor = desc("CLAIMS", "fixture");
  constructor(private readonly blocked: readonly string[] = []) {}
  health = up;
  async check(input: { text: string }) {
    const hit = this.blocked.find((b) => input.text.toLowerCase().includes(b.toLowerCase()));
    return hit ? { status: "BLOCKED" as const, reason: hit } : { status: "PASS" as const };
  }
}

/** Law register fixture: the IPB-04-45 outdated-law examples are repealed or superseded. */
export class FakeLawRegister implements LawRegisterPort {
  readonly descriptor = desc("LAW_REGISTER", "fixture");
  health = up;
  async checkCitations(
    citations: readonly string[],
  ): ReturnType<LawRegisterPort["checkCitations"]> {
    const stale: Record<string, string> = {
      "section 66a of the it act": "struck down (Shreya Singhal, 2015)",
      "companies act 1956": "Companies Act 2013",
      "privacy shield": "EU–US Data Privacy Framework",
      "rbi 2017 nbfc outsourcing directions":
        "RBI (NBFC – Managing Risks in Outsourcing) Directions 2025",
    };
    return citations.map((c) => {
      const key = Object.keys(stale).find((k) => c.toLowerCase().includes(k));
      return key
        ? { citation: c, status: "superseded" as const, replacement: stale[key]! }
        : { citation: c, status: "current" as const };
    });
  }
}

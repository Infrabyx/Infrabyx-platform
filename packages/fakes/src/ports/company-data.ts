// COMPANY_DATA contract cases and an in-memory fake (IPB-01-15; LawDocsComply PR-LDC-02, R1-D-79).
// No adapter exists until the owner chooses a data source (OWNER-QUESTIONS #102); the first one
// runs `companyDataContractCases(itsSandboxFixtures)`. The fake lets products build against the
// port now: deterministic, fictional fixtures (no real company, person or lender), amounts in
// integer paise, and every result labelled with the register date it reflects.
import { PortError } from "@infrabyx/contracts/errors";
import {
  BusinessPanCheck,
  CinLookup,
  CompanyIdLookup,
  GstinLookup,
  LeiLookup,
  LLPIN,
  LlpinLookup,
  UdyamLookup,
  type AdapterDescriptor,
  type BusinessPanResult,
  type Charge,
  type ChargeList,
  type CompanyDataEvidence,
  type CompanyDataPort,
  type CompanyRecord,
  type Director,
  type DirectorList,
  type GstinRecord,
  type LeiRecord,
  type NameMatch,
  type PortHealth,
  type UdyamRecord,
} from "@infrabyx/contracts/ports";

/** Inputs a COMPANY_DATA adapter's contract run needs: identifiers its source knows. */
export interface CompanyDataFixtures {
  /** A company with at least one director and at least one charge. */
  company: { cin: string; name: string };
  /** An LLP with at least one designated partner. */
  llp: { llpin: string; name: string };
  /** A well-formed CIN the register does not know. */
  unknownCin: string;
  /**
   * The optional lookups (PR-EQ-023). The contract cases need the part of each method the adapter
   * provides: a number the source knows, and a well-formed one it does not.
   */
  gstin?: { gstin: string; legalName: string; unknown: string };
  businessPan?: { pan: string; name: string; unknown: string };
  udyam?: { udyam: string; name: string; unknown: string };
  lei?: { lei: string; legalName: string; unknown: string };
}

export const COMPANY_DATA_FAKE_FIXTURES: CompanyDataFixtures = {
  company: { cin: "U62099KA2019PTC000001", name: "Fixture Analytics Private Limited" },
  llp: { llpin: "AAZ-0001", name: "Fixture Advisors LLP" },
  unknownCin: "U74999DL2020PTC999999",
  gstin: {
    gstin: "29AAACF0001A1Z0",
    legalName: "Fixture Analytics Private Limited",
    unknown: "07AAACF9999A1Z0",
  },
  businessPan: {
    pan: "AAACF0001A",
    name: "Fixture Analytics Private Limited",
    unknown: "AAACF9999A",
  },
  udyam: {
    udyam: "UDYAM-KA-03-0000001",
    name: "Fixture Analytics Private Limited",
    unknown: "UDYAM-DL-01-9999999",
  },
  lei: {
    lei: "FAKE00FIXTURE0000100",
    legalName: "Fixture Holdings Limited",
    unknown: "FAKE00FIXTURE9999900",
  },
};

/** The numbers of PR-EQ-023 that the fake knows. All are invented and none has a true check digit. */
export interface FakeBusinessNumbers {
  gstins: readonly Omit<GstinRecord, keyof CompanyDataEvidence>[];
  pans: readonly { pan: string; name: string; valid: boolean }[];
  udyams: readonly Omit<UdyamRecord, keyof CompanyDataEvidence>[];
  leis: readonly Omit<LeiRecord, keyof CompanyDataEvidence>[];
}

export const FAKE_BUSINESS_NUMBERS: FakeBusinessNumbers = {
  gstins: [
    {
      gstin: "29AAACF0001A1Z0",
      legalName: "Fixture Analytics Private Limited",
      tradeName: "Fixture Analytics",
      status: "active",
      statusText: "Active",
      stateCode: "29",
      registeredOn: "2019-07-01",
      cancelledOn: null,
    },
    {
      gstin: "27AAACF0003C1Z0",
      legalName: "Fixture Struck Off Private Limited",
      tradeName: null,
      status: "cancelled",
      statusText: "Cancelled suo-moto",
      stateCode: "27",
      registeredOn: "2017-07-01",
      cancelledOn: "2022-03-31",
    },
  ],
  pans: [
    { pan: "AAACF0001A", name: "Fixture Analytics Private Limited", valid: true },
    { pan: "AAACF0002B", name: "Fixture Holdings Limited", valid: true },
    { pan: "AAACF0003C", name: "Fixture Struck Off Private Limited", valid: false },
    { pan: "AAAFF0004D", name: "Fixture Advisors LLP", valid: true },
  ],
  udyams: [
    {
      udyam: "UDYAM-KA-03-0000001",
      name: "Fixture Analytics Private Limited",
      status: "active",
      statusText: "Active",
      enterpriseClass: "small",
      registeredOn: "2020-08-10",
    },
    {
      udyam: "UDYAM-MH-01-0000003",
      name: "Fixture Struck Off Private Limited",
      status: "cancelled",
      statusText: "Cancelled",
      enterpriseClass: "micro",
      registeredOn: "2020-09-01",
    },
  ],
  leis: [
    {
      lei: "FAKE00FIXTURE0000100",
      legalName: "Fixture Holdings Limited",
      status: "issued",
      statusText: "ISSUED",
      registrationId: "L65910MH1995PLC000002",
      nextRenewalOn: "2027-03-31",
    },
    {
      lei: "FAKE00FIXTURE0000300",
      legalName: "Fixture Struck Off Private Limited",
      status: "lapsed",
      statusText: "LAPSED",
      registrationId: "U51909MH2012PTC000003",
      nextRenewalOn: "2021-06-30",
    },
  ],
};

export interface FakeCompanyEntity {
  record: Omit<CompanyRecord, keyof CompanyDataEvidence>;
  directors: Director[];
  charges: Charge[];
}

/**
 * The fake register, all fictional: a private company, a listed company, an LLP and a company that
 * was struck off (PR-EQ-023).
 */
export const FAKE_COMPANY_REGISTER: readonly FakeCompanyEntity[] = [
  {
    record: {
      kind: "company",
      companyId: "U62099KA2019PTC000001",
      name: "Fixture Analytics Private Limited",
      status: "active",
      statusText: "Active",
      listed: false,
      companyClass: "Private",
      incorporatedOn: "2019-06-14",
      roc: "RoC-Bangalore",
      registeredOffice: "1 Fixture Road, Bengaluru, Karnataka 560001",
      authorisedCapitalPaise: 100_000_000,
      paidUpCapitalPaise: 10_000_000,
      contributionPaise: null,
      lastAgmOn: "2025-09-29",
      lastBalanceSheetOn: "2025-03-31",
    },
    directors: [
      {
        din: "00000001",
        name: "Asha Rao",
        designation: "managing_director",
        designationText: "Managing Director",
        appointedOn: "2019-06-14",
        ceasedOn: null,
      },
      {
        din: "00000002",
        name: "Ravi Iyer",
        designation: "director",
        designationText: "Director",
        appointedOn: "2019-06-14",
        ceasedOn: null,
      },
      {
        din: "00000003",
        name: "Meera Shah",
        designation: "additional_director",
        designationText: "Additional Director",
        appointedOn: "2021-01-04",
        ceasedOn: "2022-09-30",
      },
    ],
    charges: [
      {
        chargeId: "100000001",
        holder: "Fixture Lender Limited",
        amountPaise: 2_500_000_000,
        status: "open",
        createdOn: "2023-02-10",
        modifiedOn: "2024-05-20",
        satisfiedOn: null,
      },
      {
        chargeId: "100000002",
        holder: "Fixture Trustee Limited",
        amountPaise: 500_000_000,
        status: "satisfied",
        createdOn: "2020-08-01",
        modifiedOn: null,
        satisfiedOn: "2022-07-15",
      },
    ],
  },
  {
    record: {
      kind: "company",
      companyId: "L65910MH1995PLC000002",
      name: "Fixture Holdings Limited",
      status: "active",
      statusText: "Active",
      listed: true,
      companyClass: "Public",
      incorporatedOn: "1995-03-01",
      roc: "RoC-Mumbai",
      registeredOffice: "2 Fixture Lane, Mumbai, Maharashtra 400001",
      authorisedCapitalPaise: 50_000_000_000,
      paidUpCapitalPaise: 25_000_000_000,
      contributionPaise: null,
      lastAgmOn: "2025-08-28",
      lastBalanceSheetOn: "2025-03-31",
    },
    directors: [
      {
        din: "00000004",
        name: "Kabir Menon",
        designation: "independent_director",
        designationText: "Independent Director",
        appointedOn: "2018-04-01",
        ceasedOn: null,
      },
    ],
    charges: [],
  },
  {
    record: {
      kind: "llp",
      companyId: "AAZ-0001",
      name: "Fixture Advisors LLP",
      status: "active",
      statusText: "Active",
      listed: false,
      companyClass: null,
      incorporatedOn: "2017-11-20",
      roc: "RoC-Delhi",
      registeredOffice: "3 Fixture Marg, New Delhi, Delhi 110001",
      authorisedCapitalPaise: null,
      paidUpCapitalPaise: null,
      contributionPaise: 20_000_000,
      lastAgmOn: null,
      lastBalanceSheetOn: "2025-03-31",
    },
    directors: [
      {
        din: "00000005",
        name: "Nisha Kapoor",
        designation: "designated_partner",
        designationText: "Designated Partner",
        appointedOn: "2017-11-20",
        ceasedOn: null,
      },
      {
        din: "00000006",
        name: "Arjun Das",
        designation: "designated_partner",
        designationText: "Designated Partner",
        appointedOn: "2017-11-20",
        ceasedOn: null,
      },
    ],
    charges: [],
  },
  {
    record: {
      kind: "company",
      companyId: "U51909MH2012PTC000003",
      name: "Fixture Struck Off Private Limited",
      status: "strike_off",
      statusText: "Strike Off",
      listed: false,
      companyClass: "Private",
      incorporatedOn: "2012-05-09",
      roc: "RoC-Mumbai",
      registeredOffice: "4 Fixture Street, Mumbai, Maharashtra 400001",
      authorisedCapitalPaise: 10_000_000,
      paidUpCapitalPaise: 10_000_000,
      contributionPaise: null,
      lastAgmOn: "2018-09-28",
      lastBalanceSheetOn: "2018-03-31",
    },
    directors: [
      {
        din: "00000007",
        name: "Farhan Qureshi",
        designation: "director",
        designationText: "Director",
        appointedOn: "2012-05-09",
        ceasedOn: null,
      },
    ],
    charges: [],
  },
];

const notFound = (companyId: string) =>
  new PortError("IPB-PORT-001", "COMPANY_DATA", {
    adapter: "fake-company-data",
    detail: "the register has no such company",
    meta: { reason: "not_found", definite: true, kind: LLPIN.test(companyId) ? "llp" : "company" },
  });

const words = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** The fake's own rule: the same words, some of them, or none. */
function fakeNameMatch(asked: string, held: string): NameMatch {
  const a = words(asked);
  const h = new Set(words(held));
  if (a.length > 0 && a.length === h.size && a.every((w) => h.has(w))) return "match";
  return a.some((w) => h.has(w)) ? "partial" : "mismatch";
}

/**
 * In-memory register. `asOf` is the register date every result reflects; `stale: true` plays the
 * failover path that serves the cache when the source is down (results labelled `stale`).
 */
export class FakeCompanyData implements CompanyDataPort {
  readonly descriptor: AdapterDescriptor = {
    port: "COMPANY_DATA",
    adapter: "fake-company-data",
    residency: "IN",
    // The check of a business PAN carries REGULATED data (PR-EQ-023).
    maxDataClass: "REGULATED",
  };
  private readonly numbers: FakeBusinessNumbers;
  private readonly byId: Map<string, FakeCompanyEntity>;
  private readonly now: () => Date;
  private readonly asOf: string;
  stale: boolean;
  /** How many lookups reached the "source" (malformed identifiers never do). */
  calls = 0;
  private n = 0;
  constructor(
    o: {
      register?: readonly FakeCompanyEntity[];
      numbers?: FakeBusinessNumbers;
      asOf?: string;
      stale?: boolean;
      now?: () => Date;
    } = {},
  ) {
    this.byId = new Map((o.register ?? FAKE_COMPANY_REGISTER).map((e) => [e.record.companyId, e]));
    this.numbers = o.numbers ?? FAKE_BUSINESS_NUMBERS;
    this.now = o.now ?? (() => new Date());
    this.asOf = o.asOf ?? "2026-11-01";
    this.stale = o.stale ?? false;
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: this.now().toISOString() };
  }

  private ev(): CompanyDataEvidence {
    return {
      vendorRef: `fake-company-data-${++this.n}`,
      adapter: "fake-company-data",
      asOf: this.asOf,
      stale: this.stale,
      checkedAt: this.now().toISOString(),
    };
  }

  private find(companyId: string): FakeCompanyEntity | undefined {
    this.calls++;
    return this.byId.get(companyId);
  }

  async lookupCin(cin: string): Promise<CompanyRecord | null> {
    const { cin: id } = CinLookup.parse({ cin });
    const e = this.find(id);
    return e ? { ...structuredClone(e.record), ...this.ev() } : null;
  }

  async lookupLlpin(llpin: string): Promise<CompanyRecord | null> {
    const { llpin: id } = LlpinLookup.parse({ llpin });
    const e = this.find(id);
    return e ? { ...structuredClone(e.record), ...this.ev() } : null;
  }

  async getDirectors(companyId: string): Promise<DirectorList> {
    const { companyId: id } = CompanyIdLookup.parse({ companyId });
    const e = this.find(id);
    if (!e) throw notFound(id);
    return { ...this.ev(), companyId: id, directors: structuredClone(e.directors) };
  }

  async getCharges(companyId: string): Promise<ChargeList> {
    const { companyId: id } = CompanyIdLookup.parse({ companyId });
    const e = this.find(id);
    if (!e) throw notFound(id);
    return { ...this.ev(), companyId: id, charges: structuredClone(e.charges) };
  }

  private hit<T extends object>(row: T | undefined): (T & CompanyDataEvidence) | null {
    this.calls++;
    return row ? { ...structuredClone(row), ...this.ev() } : null;
  }

  async gstinLookup(gstin: string): Promise<GstinRecord | null> {
    const r = GstinLookup.parse({ gstin });
    return this.hit(this.numbers.gstins.find((x) => x.gstin === r.gstin));
  }

  async verifyBusinessPan(
    raw: Parameters<NonNullable<CompanyDataPort["verifyBusinessPan"]>>[0],
  ): Promise<BusinessPanResult> {
    const r = BusinessPanCheck.parse(raw);
    this.calls++;
    const held = this.numbers.pans.find((x) => x.pan === r.pan);
    if (!held?.valid)
      return { ...this.ev(), status: held ? "invalid" : "not_found", nameMatch: "mismatch" };
    return { ...this.ev(), status: "valid", nameMatch: fakeNameMatch(r.name, held.name) };
  }

  async lookupUdyam(udyam: string): Promise<UdyamRecord | null> {
    const r = UdyamLookup.parse({ udyam });
    return this.hit(this.numbers.udyams.find((x) => x.udyam === r.udyam));
  }

  async lookupLei(lei: string): Promise<LeiRecord | null> {
    const r = LeiLookup.parse({ lei });
    return this.hit(this.numbers.leis.find((x) => x.lei === r.lei));
  }
}

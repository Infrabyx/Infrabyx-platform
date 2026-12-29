// BUREAU adapters `experian`, `equifax` and `crif` (CRIF High Mark), in the owner's order after CIBIL
// (#97; order of 29 Dec 2026, group C; R1-D-759). Each is the frame without a dialect: these CICs
// publish no interface document, so nothing about their paths or fields is known here, and nothing is
// guessed. The member brings its dialect (frame.ts); docs/connections/bureaus.md lists what to ask for.
// Off behind `int.bureau.<cic>.enabled`, and `unproven`.
//
// The lender itself is the member of the CIC: a dialect signs in with the lender's own credentials,
// never with the platform's or another lender's.
import { PortError } from "@infrabyx/contracts/errors";
import {
  type AdapterDescriptor,
  type BureauReport,
  type CreditBureau,
  type CreditBureauPort,
  type PortCall,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import {
  BureauFrame,
  type BureauDialect,
  type BureauFrameOptions,
  type BureauPullRecord,
} from "./frame.js";

export interface MemberBureauOptions extends BureauFrameOptions {
  /** The member's dialect. Without it every call refuses `not_configured`. */
  dialect?: BureauDialect;
}

export class ExperianBureau extends BureauFrame {
  readonly descriptor: AdapterDescriptor = {
    port: "BUREAU",
    adapter: "experian",
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  constructor(o: MemberBureauOptions) {
    super({ adapter: "experian", name: "Experian", bureau: "experian", dialect: o.dialect }, o);
  }
}

export class EquifaxBureau extends BureauFrame {
  readonly descriptor: AdapterDescriptor = {
    port: "BUREAU",
    adapter: "equifax",
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  constructor(o: MemberBureauOptions) {
    super({ adapter: "equifax", name: "Equifax", bureau: "equifax", dialect: o.dialect }, o);
  }
}

export class CrifBureau extends BureauFrame {
  readonly descriptor: AdapterDescriptor = {
    port: "BUREAU",
    adapter: "crif",
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  constructor(o: MemberBureauOptions) {
    super({ adapter: "crif", name: "CRIF High Mark", bureau: "crif", dialect: o.dialect }, o);
  }
}

/**
 * All the CICs of a lender behind one port. `pull` goes to the CIC that the request names, and
 * `status` to the one that was asked. A pull never moves to another CIC by itself: that would be a
 * second enquiry about the person, which their consent has to cover. The product decides that.
 * Events go to the CIC's own adapter, as each CIC has its own address.
 *
 * With `allowed` (`connectionOrder("credit_bureau", facts)`) a new pull goes only to a CIC that the
 * workspace has chosen and that can be used; a pull that was made already is still read back.
 */
export function creditBureaus(o: {
  adapters: Partial<Record<CreditBureau, CreditBureauPort>>;
  pulls: { get(pullId: string): Promise<BureauPullRecord | undefined> };
  allowed?: (call?: PortCall) => Promise<readonly string[]>;
}): CreditBureauPort {
  const refused = (detail: string, reason: string) =>
    new PortError("IPB-PORT-001", "BUREAU", { detail, meta: { reason, definite: true } });
  const of = (b: CreditBureau): CreditBureauPort => {
    const a = o.adapters[b];
    if (!a) throw refused(`no adapter for ${b}`, "unsupported_bureau");
    return a;
  };
  return {
    descriptor: {
      port: "BUREAU",
      adapter: "credit-bureaus",
      residency: "IN",
      maxDataClass: "REGULATED",
    },
    async pull(req, call): Promise<BureauReport> {
      const a = of(req.bureau);
      if (o.allowed && !(await o.allowed(call)).includes(req.bureau))
        throw refused(`${req.bureau} is not chosen for this workspace`, "no_connection");
      return a.pull(req, call);
    },
    async status(pullId, call): Promise<BureauReport> {
      const rec = await o.pulls.get(pullId);
      if (!rec) throw refused("no such pull", "unknown_pull");
      return of(rec.bureau ?? "cibil").status(pullId, call);
    },
    async handleWebhook(): Promise<BureauReport> {
      throw refused("an event goes to the adapter of the CIC that sent it", "unsupported");
    },
    async health(): Promise<PortHealth> {
      const all = await Promise.all(Object.values(o.adapters).map((a) => a.health()));
      const up = all.filter((h) => h.status === "up").length;
      return {
        status: up === 0 ? "down" : up === all.length ? "up" : "degraded",
        latency_ms: Math.max(0, ...all.map((h) => h.latency_ms)),
        checked_at: new Date().toISOString(),
      };
    },
  };
}

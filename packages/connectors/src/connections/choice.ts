// Which vendor answers: the tenant's choice in the settings, changed by two people and without new code
// (R1-D-760). A vendor is used only when the service knows it, the product has built it, its switch is
// on, and, from staging upwards, its sandbox leg was green (IPB-DEV-04 gate B, as in the routing check).
// A choice that leaves nobody is refused. It never falls back to a vendor that nobody chose. While nobody
// has chosen, the platform's own setting counts (`int.<port>.provider`), as before.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { KycMethod, Port, PortCall, PortHealth } from "@infrabyx/contracts/ports";
import { PROVEN_ONLY_ENVS } from "@infrabyx/contracts/routing";
import {
  connectionKey,
  CONNECTIONS,
  connectionService,
  type ConnectionService,
  type ConnectionVendor,
} from "./catalogue.js";

/** What is known at the moment of a call: settings are read by the caller, for its tenant. */
export interface ConnectionFacts {
  /** The value of `int.connections.<service>`; an empty list chooses nothing. */
  chosen: (service: string) => Promise<readonly string[]> | readonly string[];
  /** The value of the platform's own setting for a service, such as `int.sms.provider`. */
  provider: (key: string) => Promise<string | null | undefined> | string | null | undefined;
  /** The value of a vendor's switch. */
  isOn: (enabledBy: string) => Promise<boolean> | boolean;
  /** The adapters the product has built, by name. */
  built: ReadonlySet<string>;
  /** `loadUnprovenAdapters(...)` of `@infrabyx/config/routing`. */
  unproven: ReadonlySet<string>;
  /** `APP_ENV`. */
  env: string;
}

export const VENDOR_STATES = ["ready", "off", "not_built", "not_tried"] as const;
export type VendorState = (typeof VENDOR_STATES)[number];

export interface VendorLine {
  adapter: string;
  name: string;
  state: VendorState;
  /** On at the platform; `null` for a vendor without a switch. */
  on: boolean | null;
  /** Its sandbox leg was green. */
  tried: boolean;
  /** 1 for the first choice, and so on; `null` when it is not chosen. */
  place: number | null;
}

export interface ConnectionLine {
  service: string;
  port: string;
  /** The setting that holds the choice. */
  key: string;
  /** Somebody chose; otherwise the platform's setting or order counts. */
  chosen: boolean;
  /** The vendor that a new call goes to; `null` when none can take it. */
  inUse: string | null;
  vendors: VendorLine[];
}

const need = (service: string): ConnectionService => {
  const s = connectionService(service);
  if (!s) throw new RangeError(`no connection is called ${service}`);
  return s;
};

/** One service with all its vendors, for the page and for the choice. */
export async function connectionLine(service: string, f: ConnectionFacts): Promise<ConnectionLine> {
  const s = need(service);
  const chosen = await f.chosen(service);
  const usual = chosen.length || !s.provider ? undefined : await f.provider(s.provider);
  const order = chosen.length ? chosen : usual ? [usual] : s.vendors.map((v) => v.adapter);
  // The platform's setting may name an adapter for tests, such as `mailpit`, which is no vendor.
  const known: readonly ConnectionVendor[] =
    usual && !s.vendors.some((v) => v.adapter === usual)
      ? [...s.vendors, { adapter: usual, name: usual }]
      : s.vendors;
  const strict = (PROVEN_ONLY_ENVS as readonly string[]).includes(f.env);
  const vendors = await Promise.all(
    known.map(async (v): Promise<VendorLine> => {
      const on = v.enabledBy ? await f.isOn(v.enabledBy) : null;
      const tried = !f.unproven.has(v.adapter);
      const at = order.indexOf(v.adapter);
      return {
        adapter: v.adapter,
        name: v.name,
        on,
        tried,
        place: at < 0 ? null : at + 1,
        state: !f.built.has(v.adapter)
          ? "not_built"
          : on === false
            ? "off"
            : strict && !tried
              ? "not_tried"
              : "ready",
      };
    }),
  );
  const usable = vendors
    .filter((v) => v.state === "ready" && v.place !== null)
    .sort((a, b) => a.place! - b.place!);
  return {
    service,
    port: s.port,
    key: connectionKey(service),
    chosen: chosen.length > 0,
    inUse: usable[0]?.adapter ?? null,
    vendors,
  };
}

/** Every service, for the page "Connections". Names and states only, never a credential. */
export const connectionLines = (f: ConnectionFacts): Promise<ConnectionLine[]> =>
  Promise.all(CONNECTIONS.map((c) => connectionLine(c.service, f)));

/** The vendors that may take a call now, in order; refused when there is none. */
export async function connectionOrder(service: string, f: ConnectionFacts): Promise<string[]> {
  const line = await connectionLine(service, f);
  const names = line.vendors
    .filter((v) => v.state === "ready" && v.place !== null)
    .sort((a, b) => a.place! - b.place!)
    .map((v) => v.adapter);
  if (names.length === 0)
    throw new PortError("IPB-PORT-001", line.port, {
      detail: `no vendor for ${service} can be used`,
      meta: { reason: "no_connection", definite: true },
    });
  return names;
}

/**
 * Check a choice before it goes to `SettingsService.set`, which starts the approval by a second person.
 * A name that the service does not know, or one twice, is refused with the names that exist.
 */
export function assertConnectionChoice(service: string, order: readonly string[]): void {
  const known = need(service).vendors.map((v) => v.adapter);
  const bad = order.filter((a, i) => !known.includes(a) || order.indexOf(a) !== i);
  if (bad.length)
    throw new IpbError("IPB-UX-008", {
      detail: `${connectionKey(service)}: ${bad.join(", ")} cannot be chosen; there is ${known.join(", ") || "no vendor"}`,
      meta: { key: connectionKey(service), reason: "unknown_vendor" },
    });
}

/**
 * A port whose vendor is chosen at each call. `adapters` are the ones the product has built, by name.
 * It takes the first usable vendor and stays there: moving on after a failure would do a thing twice.
 * What a vendor already holds (an envelope, a consent, an order) is asked at that vendor: `at(name)`.
 */
export function chosenPort<P extends Port>(o: {
  service: string;
  adapters: Readonly<Record<string, P>>;
  /** The facts for the tenant of this call. */
  facts: () => Promise<Omit<ConnectionFacts, "built">> | Omit<ConnectionFacts, "built">;
}): { now: () => Promise<P>; at: (adapter: string) => P } {
  const built = new Set(Object.keys(o.adapters));
  const at = (adapter: string): P => {
    const a = built.has(adapter) ? o.adapters[adapter] : undefined;
    if (!a)
      throw new PortError("IPB-PORT-001", need(o.service).port, {
        adapter,
        detail: `${adapter} is not built here`,
        meta: { reason: "no_connection", definite: true },
      });
    return a;
  };
  need(o.service);
  return {
    at,
    now: async () => at((await connectionOrder(o.service, { ...(await o.facts()), built }))[0]!),
  };
}

export interface ConnectionTest {
  adapter: string;
  /** `up`: the vendor answered as it should. */
  status: PortHealth["status"];
  /** `false`: this vendor has no such question, so nobody was asked and `status` is our own state. */
  asked: boolean;
  latencyMs: number;
  at: string;
}

/**
 * The test button: the adapter's own health check, which names no person and costs nothing where the
 * vendor allows that. A second press within ten seconds gets the first answer. The caller checks the
 * role, and shows neither an address nor an error text of the vendor.
 */
export function connectionTester(o: {
  adapters: Readonly<Record<string, Port>>;
  now?: () => Date;
}): (adapter: string) => Promise<ConnectionTest> {
  const last = new Map<string, { at: number; test: Promise<ConnectionTest> }>();
  const now = o.now ?? (() => new Date());
  return (adapter) => {
    const t = now().getTime();
    const held = last.get(adapter);
    if (held && t - held.at < 10_000) return held.test;
    const port = Object.hasOwn(o.adapters, adapter) ? o.adapters[adapter] : undefined;
    if (!port) return Promise.reject(new RangeError(`${adapter} is not built here`));
    const test = port.health().then(
      (h) => ({
        adapter,
        status: h.status,
        asked: h.detail?.probed !== false,
        latencyMs: h.latency_ms,
        at: h.checked_at,
      }),
      () => ({
        adapter,
        status: "down" as const,
        asked: true,
        latencyMs: 0,
        at: now().toISOString(),
      }),
    );
    last.set(adapter, { at: t, test });
    return test;
  };
}

const KYC_SERVICE: Partial<Record<KycMethod, string>> = {
  pan: "kyc_pan",
  face_match: "kyc_face_match",
  liveness: "kyc_liveness",
  aadhaar_offline: "kyc_aadhaar_offline",
  digilocker: "kyc_digilocker",
  aadhaar_otp: "kyc_aadhaar_otp",
  bank_account: "kyc_bank_account",
  ckyc_search: "kyc_ckyc",
  ckyc_download: "kyc_ckyc",
};

/**
 * `chosen` of `kycMethodRouter` from the settings. `undefined` while nobody has chosen and for a method
 * without a service: the router's own order then counts, as before.
 */
export const kycOrderBySetting =
  (facts: (call?: PortCall) => Promise<ConnectionFacts> | ConnectionFacts) =>
  async (method: KycMethod, call?: PortCall): Promise<readonly string[] | undefined> => {
    const service = KYC_SERVICE[method];
    if (!service) return undefined;
    const f = await facts(call);
    return (await f.chosen(service)).length ? connectionOrder(service, f) : undefined;
  };

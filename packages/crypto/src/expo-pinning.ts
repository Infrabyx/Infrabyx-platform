// Certificate pinning for the phone apps of the products (PR-UDF-101; R1-D-756; IPB-02-50): an app
// that is built with Expo then speaks to its own servers only when one of the certification
// authorities that the product named has signed the server's certificate.
//
// It is configured in the native projects while the app is built, on Android as a network security
// configuration and on iOS as `NSPinnedDomains`, both of the operating system. An update over the air
// changes only JavaScript, so it can neither change the pins nor break them.
//
// Pins are of certification authorities and never of the server's own certificate, which changes
// every few weeks. At least two are needed, the one in use and one to change to, because a phone
// that knows only a lost one can no longer reach the product. After `expires` Android goes back to
// its usual check; iOS knows no such day (guide: how to change a pin).
//
// `app.config.ts`:
//   import * as plugins from "expo/config-plugins";
//   export default ({ config }) =>
//     withCertificatePins(config, certificatePins({ profile, hosts, pins, expires }), plugins);
import { X509Certificate } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256 } from "./hash.js";

/** Builds that may do without pins; every other one needs them. */
export const UNPINNED_PROFILES = ["development", "preview"] as const;
/** A build whose pins end sooner than this would lose them before most people have updated. */
export const PIN_MIN_DAYS = 90;
/** Two years: nobody remembers a longer one. */
export const PIN_MAX_DAYS = 731;
const DAY = 86_400_000;
const FILE = "infrabyx_network_security";

export interface CertificatePins {
  /** The hosts themselves; what is below them is not pinned. */
  hosts: readonly string[];
  /** Base64 of the SHA-256 of the authority's public key (`authorityPin`). */
  pins: readonly string[];
  /** The last day, `YYYY-MM-DD`. */
  expires: string;
}

export interface CertificatePinValues {
  /** The build's profile: `development`, `preview`, or any other, which needs pins. */
  profile: string;
  hosts?: readonly string[] | undefined;
  pins?: readonly string[] | undefined;
  expires?: string | undefined;
  now?: Date;
}

const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const isPin = (p: string) =>
  /^[A-Za-z0-9+/]{43}=$/.test(p) && Buffer.from(p, "base64").toString("base64") === p;
const isDay = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  new Date(d).toISOString().startsWith(d);

/**
 * The pins of a build, checked; `null` for a development or preview build that names none. Any other
 * problem ends the build with all of them in one message.
 */
export function certificatePins(v: CertificatePinValues): CertificatePins | null {
  const { hosts = [], pins = [], expires = "" } = v;
  const free = (UNPINNED_PROFILES as readonly string[]).includes(v.profile);
  if (free && !hosts.length && !pins.length && !expires) return null;
  const problems: string[] = [];
  if (!hosts.length) problems.push("no host is named");
  for (const h of hosts) if (!HOST.test(h)) problems.push(`${JSON.stringify(h)} is no host name`);
  if (new Set(hosts).size !== hosts.length) problems.push("a host is named twice");
  for (const p of pins)
    if (!isPin(p)) problems.push(`${JSON.stringify(p)} is no SHA-256 of a public key in base64`);
  if (new Set(pins).size < 2)
    problems.push("two different pins are needed, the one in use and one to change to");
  if (!isDay(expires)) problems.push("the last day must be written YYYY-MM-DD");
  else {
    const days = (Date.parse(expires) - (v.now ?? new Date()).getTime()) / DAY;
    if (days < PIN_MIN_DAYS)
      problems.push(`the last day must be at least ${PIN_MIN_DAYS} days away`);
    if (days > PIN_MAX_DAYS)
      problems.push(`the last day must be at most ${PIN_MAX_DAYS} days away`);
  }
  if (problems.length)
    throw new Error(`certificate pins of the build "${v.profile}": ${problems.join("; ")}`);
  return { hosts: [...hosts], pins: [...new Set(pins)], expires };
}

/** The pin of a certification authority. A server's own certificate is refused. */
export function authorityPin(certificate: string | Uint8Array): string {
  const c = new X509Certificate(certificate);
  if (!c.ca)
    throw new Error("this is no certificate of an authority: pin what signed the server's own one");
  const key = c.publicKey.export({ type: "spki", format: "der" });
  return Buffer.from(sha256(new Uint8Array(key))).toString("base64");
}

/**
 * Whether phones with these pins will reach a server that shows this chain (leaf first, with the
 * authorities): for a step of the release that asks the real server, so that wrong pins never ship.
 */
export function pinsMatchChain(pins: Pick<CertificatePins, "pins">, chain: readonly string[]) {
  return chain.some((pem) => {
    const c = new X509Certificate(pem);
    return c.ca && pins.pins.includes(authorityPin(pem));
  });
}

/** Android's `network_security_config`: these hosts pinned, and nothing without encryption. */
export function androidNetworkSecurity(p: CertificatePins): string {
  // Every value was checked by `certificatePins`: none can hold a character of XML.
  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="false">
${p.hosts.map((h) => `    <domain includeSubdomains="false">${h}</domain>`).join("\n")}
    <pin-set expiration="${p.expires}">
${p.pins.map((x) => `      <pin digest="SHA-256">${x}</pin>`).join("\n")}
    </pin-set>
  </domain-config>
</network-security-config>
`;
}

type Dictionary = Record<string, unknown>;

/** iOS' App Transport Security with the pins added; the rest of it stays. */
export function iosTransportSecurity(existing: unknown, p: CertificatePins): Dictionary {
  const now = (existing ?? {}) as Dictionary;
  if (now["NSAllowsArbitraryLoads"] === true)
    throw new Error("certificate pins: NSAllowsArbitraryLoads is on, which allows any connection");
  const domains = (now["NSPinnedDomains"] ?? {}) as Dictionary;
  for (const h of p.hosts)
    if (h in domains) throw new Error(`certificate pins: ${h} is pinned by something else already`);
  return {
    ...now,
    NSPinnedDomains: {
      ...domains,
      ...Object.fromEntries(
        p.hosts.map((h) => [
          h,
          {
            NSIncludesSubdomains: false,
            NSPinnedCAIdentities: p.pins.map((x) => ({ "SPKI-SHA256-BASE64": x })),
          },
        ]),
      ),
    },
  };
}

interface Manifest {
  manifest: { application?: { $: Record<string, string | undefined> }[] };
}
interface Step<R> {
  modRequest: { platformProjectRoot: string };
  modResults: R;
}
/** What is used of `expo/config-plugins`; the product passes its own, so nothing is installed here. */
export interface ExpoConfigPlugins {
  withInfoPlist: unknown;
  withAndroidManifest: unknown;
  withDangerousMod: unknown;
}

/** Writes the pins into both native projects while they are made. With `null` nothing changes. */
export function withCertificatePins<C>(
  config: C,
  pins: CertificatePins | null,
  plugins: ExpoConfigPlugins,
): C {
  if (!pins) return config;
  type Plugin<R> = (c: C, step: (s: Step<R>) => Step<R>) => C;
  const withInfoPlist = plugins.withInfoPlist as Plugin<Dictionary>;
  const withAndroidManifest = plugins.withAndroidManifest as Plugin<Manifest>;
  const withDangerousMod = plugins.withDangerousMod as (
    c: C,
    step: [platform: "android", (s: Step<unknown>) => Promise<Step<unknown>>],
  ) => C;
  const key = "android:networkSecurityConfig";
  let c = withDangerousMod(config, [
    "android",
    async (s) => {
      const dir = join(s.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${FILE}.xml`), androidNetworkSecurity(pins));
      return s;
    },
  ]);
  c = withAndroidManifest(c, (s) => {
    const app = s.modResults.manifest.application?.[0];
    if (!app) throw new Error("certificate pins: the Android manifest names no application");
    // An app has one such file: a second one would silently take the place of the first.
    if (app.$[key] && app.$[key] !== `@xml/${FILE}`)
      throw new Error(`certificate pins: the app already has ${app.$[key]}`);
    app.$[key] = `@xml/${FILE}`;
    return s;
  });
  return withInfoPlist(c, (s) => {
    s.modResults["NSAppTransportSecurity"] = iosTransportSecurity(
      s.modResults["NSAppTransportSecurity"],
      pins,
    );
    return s;
  });
}

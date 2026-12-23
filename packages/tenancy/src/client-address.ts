// The client's address behind trusted proxies (EquatorCl PR-EQ-016; IPB-02 rate limits; R1-D-539),
// for a rate-limit key. Each proxy appends the address it saw to `X-Forwarded-For`, so the header
// grows to the right: the entries on its left are whatever the client sent, and keying on the first
// one lets a caller pick a new key for every request. Only entries appended by a trusted proxy
// decide the answer here.
import { BlockList, isIP } from "node:net";

export interface ClientAddressInput {
  /** The `X-Forwarded-For` header as received (`null` or absent: none; a list is joined in order). */
  forwardedFor?: string | readonly string[] | null | undefined;
  /** The socket's remote address. Next.js does not give one: leave it out and trust a count. */
  peer?: string | null | undefined;
}

/**
 * How the proxies in front of the app are known.
 * `proxies`: how many there are, 0 to 10, each appending one entry.
 * `networks`: their addresses, as IPs or CIDR blocks; needs the socket's `peer`.
 */
export type ProxyTrust = { proxies: number } | { networks: readonly string[] };

const MAX_PROXIES = 10;

/** One form per address: no port, IPv4-mapped IPv6 as IPv4, IPv6 compressed in lower case. */
function normalise(raw: string | undefined | null): string | null {
  let v = (raw ?? "").trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(v);
  if (bracketed) v = bracketed[1]!;
  else if (/^[\d.]+:\d{1,5}$/.test(v)) v = v.slice(0, v.indexOf(":"));
  const kind = isIP(v);
  if (kind === 4) return v;
  if (kind !== 6 || v.includes("%")) return null;
  const c = new URL(`http://[${v}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(c);
  if (!mapped) return c;
  const [hi, lo] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

function blockList(networks: readonly string[]): BlockList {
  const list = new BlockList();
  for (const n of networks) {
    const m = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(n);
    const kind = m ? isIP(m[1]!) : 0;
    const width = kind === 6 ? 128 : 32;
    const prefix = m?.[2] === undefined ? width : Number(m[2]);
    if (!m || !kind || prefix > width)
      throw new RangeError(`a trusted proxy network is an IP address or a CIDR block, not "${n}"`);
    list.addSubnet(m[1]!, prefix, kind === 6 ? "ipv6" : "ipv4");
  }
  return list;
}

/** The last `n` entries of the header, nearest proxy last; the rest is never read. */
const lastEntries = (h: ClientAddressInput["forwardedFor"], n: number): string[] => {
  const s = typeof h === "string" ? h : (h ?? []).join(",");
  const out: string[] = [];
  for (let end = s.length; out.length < n && end >= 0 && s !== "";) {
    const comma = end === 0 ? -1 : s.lastIndexOf(",", end - 1);
    out.unshift(s.slice(comma + 1, end));
    end = comma;
  }
  return out;
};

/**
 * The client's full address, for the audit ledger; `clientLimitKey` is the one for a rate limit.
 * `null` when nothing trustworthy names one: never fall back to the header's own text. With fewer entries than the trusted proxies append, or an entry that is not
 * an address, the answer falls back towards the socket, never to the client's own text.
 */
export function clientAddress(input: ClientAddressInput, trust: ProxyTrust): string | null {
  const peer = normalise(input.peer);
  if ("proxies" in trust) {
    const n = trust.proxies;
    if (!Number.isInteger(n) || n < 0 || n > MAX_PROXIES)
      throw new RangeError(
        `the number of trusted proxies is a whole number from 0 to ${MAX_PROXIES}`,
      );
    if (n === 0) return peer;
    const entries = lastEntries(input.forwardedFor, n);
    return (entries.length === n ? normalise(entries[0]) : null) ?? peer;
  }
  const proxies = blockList(trust.networks);
  if (!peer) throw new RangeError("trusted proxy networks need the socket's peer address");
  let at = peer;
  for (const entry of lastEntries(input.forwardedFor, MAX_PROXIES).reverse()) {
    if (!proxies.check(at, isIP(at) === 6 ? "ipv6" : "ipv4")) return at;
    const next = normalise(entry);
    if (!next) return at;
    at = next;
  }
  return at;
}

/**
 * What a rate limit is keyed on (owner, 23 Dec 2026; R1-D-541): an IPv4 address as it is, an IPv6
 * address as its /64, because one subscriber usually holds at least a /64. An IPv4-mapped IPv6
 * address counts as its IPv4 address. `null` as in `clientAddress`: use one shared key and log a
 * warning without an address, since the proxy setting is probably wrong.
 */
export function clientLimitKey(input: ClientAddressInput, trust: ProxyTrust): string | null {
  const address = clientAddress(input, trust);
  if (!address || isIP(address) !== 6) return address;
  const [head = "", tail] = address.split("::");
  const groups = head ? head.split(":") : [];
  const after = tail ? tail.split(":") : [];
  if (tail !== undefined)
    groups.push(...Array<string>(8 - groups.length - after.length).fill("0"), ...after);
  return `${new URL(`http://[${groups.slice(0, 4).join(":")}::]/`).hostname.slice(1, -1)}/64`;
}

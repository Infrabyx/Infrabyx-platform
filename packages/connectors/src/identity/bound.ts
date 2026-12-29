// A caller from outside whose token is bound to its key or its certificate (PR-FBX-940, PR-FBX-94;
// R1-D-753; Ecosystem Spec §3.6, §4.2, §9.2). `applyKeycloakBoundClient` registers it at your identity
// provider for one tenant, one company and named rights. `BoundGuard` checks a call: the token, and
// that the caller holds what the token is bound to (DPoP, RFC 9449, or the certificate of the
// connection, RFC 8705). `BoundAsker` is the caller's side for a product of the group. Whether the
// company agreed is the list of links (`ProductLinks` in `tenancy`), so nothing is answered before two
// people made a link. No new cryptography: C-11's proof and `x5t#S256`.
import { IpbError } from "@infrabyx/contracts/errors";
import {
  BOUND_RIGHT,
  MACHINE_COMPANY,
  machineTokenAudience,
  type BoundCall,
  type BoundClient,
} from "@infrabyx/contracts/machine";
import {
  createDpopKey,
  createDpopProof,
  JwksCache,
  verifyDpopProof,
  verifyJwt,
  type ClientCertificate,
  type DpopKey,
  type MachineKey,
  type ReplayStore,
} from "@infrabyx/crypto";
import type { createEgress } from "../core/http.js";
import {
  applyKeycloakClient,
  clientToken,
  MACHINE_TOKEN_MAX_SECONDS,
  signIn,
  type KeycloakClientTarget,
} from "./machine.js";

type Egress = ReturnType<typeof createEgress>;

export type TokenBinding = "dpop" | "certificate";

export interface KeycloakBoundClientOptions extends KeycloakClientTarget {
  client: BoundClient;
  /**
   * `dpop`: the token is bound to a key that the caller proves with each request. `certificate`: to the
   * certificate with which it reaches the token endpoint and then your API; the proxy in front of
   * Keycloak has to hand that certificate over (guide).
   */
  binding: TokenBinding;
}

const names = (c: BoundClient): void => {
  if (!c.rights.length || c.rights.some((r) => !BOUND_RIGHT.test(r)))
    throw new RangeError("rights: at least one, each domain.resource:action");
  if (!MACHINE_COMPANY.test(c.company) || !MACHINE_COMPANY.test(c.tenantId))
    throw new RangeError("tenantId and company: an id, never a name");
};

/**
 * Creates or changes the client of an outside caller. It has no secret, no sign-in page and no role:
 * it signs in with an assertion of its own key (`private_key_jwt`, ES256), and its token lives five
 * minutes, for one tenant, one company and the rights that you name. A deploy job runs it.
 */
export async function applyKeycloakBoundClient(o: KeycloakBoundClientOptions): Promise<void> {
  const { client: c } = o;
  names(c);
  await applyKeycloakClient(o, {
    clientId: c.clientId,
    name: `${c.product} for ${c.company}`,
    claims: {
      party: c.product,
      tenant: c.tenantId,
      company: c.company,
      rights: c.rights.join(" "),
    },
    attributes: {
      "dpop.bound.access.tokens": String(o.binding === "dpop"),
      "tls.client.certificate.bound.access.tokens": String(o.binding === "certificate"),
    },
  });
}

export interface BoundGuardOptions {
  /** Your own issuer and its keys. */
  issuer: string;
  jwksUrl: string;
  egress: Egress;
  audience: string;
  /** Shared by all instances: `PostgresReplayStore` or the like. */
  replay: ReplayStore;
  now?: () => number;
}

/** What a server hands over from a request. */
export interface BoundRequest {
  authorization: string | undefined;
  /** The `DPoP` header. */
  dpop?: string | undefined;
  /** What `readClientCertificate` read from the connection, or from your own edge's header. */
  certificate?: ClientCertificate | undefined;
  method: string;
  /** The address as the caller sees it, with `https://` and your public host. */
  url: string;
}

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export class BoundGuard {
  private readonly jwks: JwksCache;

  constructor(private readonly o: BoundGuardOptions) {
    this.jwks = new JwksCache({
      fetchJwks: async () => {
        const r = await o.egress(o.jwksUrl);
        if (r.status !== 200) throw new Error(`JWKS answered ${r.status}`);
        return r.json<{ keys: unknown[] }>();
      },
      ...(o.now ? { now: o.now } : {}),
    });
  }

  /**
   * For a route that names this right. IPB-IDN-001 for a bad sign-in, IPB-SEC-005 for a right that the
   * client lacks. Then ask `ProductLinks.answer`, in the tenant that the call names.
   */
  async verify<R extends string>(r: BoundRequest, right: R): Promise<BoundCall<R>> {
    const [, scheme, token] =
      /^(DPoP|Bearer) ([A-Za-z0-9_.-]+)$/i.exec(r.authorization ?? "") ?? [];
    if (!scheme || !token) throw signIn("no token");
    const now = this.o.now?.() ?? Date.now();
    const { claims } = await verifyJwt(
      token,
      {
        issuer: this.o.issuer,
        audience: machineTokenAudience(this.o.audience),
        algorithms: ["ES256"],
        resolveKey: this.jwks.resolveKey,
        clockSkewSeconds: 30,
      },
      now,
    );
    const { iat, exp, azp, party, tenant, company, rights, cnf, jti } = claims;
    if (typeof iat !== "number" || exp - iat > MACHINE_TOKEN_MAX_SECONDS)
      throw signIn("the token lives too long");
    if (![azp, party, tenant, company, rights].every(text)) throw signIn("not a bound client");
    const held = typeof cnf === "object" && cnf !== null ? (cnf as Record<string, unknown>) : {};
    const [jkt, x5t] = [held["jkt"], held["x5t#S256"]];
    if (text(jkt) === text(x5t)) throw signIn("the token is not bound to one key", "unbound");
    let callId: string;
    if (text(jkt)) {
      // The scheme says what the token is: a bound one is never taken as a plain bearer (RFC 9449 §7.1).
      if (!/^dpop$/i.test(scheme) || !r.dpop) throw signIn("no proof of the key", "unbound");
      const p = await verifyDpopProof(r.dpop, {
        method: r.method.toUpperCase(),
        url: r.url,
        replay: this.o.replay,
        accessToken: token,
        jkt,
        now: new Date(now),
      });
      if (!p.ok) throw signIn("the proof of the key does not hold", p.reason);
      callId = p.jti;
    } else {
      if (!/^bearer$/i.test(scheme) || !r.certificate) throw signIn("no certificate", "unbound");
      if (r.certificate.x5tS256 !== x5t) throw signIn("another certificate", "x5t");
      callId = text(jti) ? jti : "";
    }
    if (!(rights as string).split(" ").includes(right))
      throw new IpbError("IPB-SEC-005", {
        detail: "this route needs another right",
        meta: { refusal: "machine_right" },
      });
    return {
      clientId: azp as string,
      product: party as string,
      right,
      company: company as string,
      tenantId: tenant as string,
      binding: text(jkt) ? "dpop" : "certificate",
      callId,
    };
  }
}

export interface BoundAskerOptions extends MachineKey {
  /** The issuer of the system that is asked. */
  issuer: string;
  tokenUrl: string;
  clientId: string;
  /** Reaches `tokenUrl` only (`createEgress`). */
  egress: Egress;
}

/** The side that asks, with DPoP: one key for each instance, in memory, never written down. */
export class BoundAsker {
  private readonly key: DpopKey = createDpopKey();
  private token: { value: string; until: number } | null = null;

  constructor(private readonly o: BoundAskerOptions) {}

  private proof(htm: string, htu: string, accessToken?: string): string {
    return createDpopProof({
      key: this.key,
      htm,
      htu,
      now: this.o.now?.() ?? Date.now(),
      ...(accessToken !== undefined ? { accessToken } : {}),
    });
  }

  /** The two headers of one call. Make them anew for every try: a proof is used once. */
  async headers(c: { method: string; url: string }): Promise<{
    authorization: string;
    dpop: string;
  }> {
    const now = this.o.now?.() ?? Date.now();
    if (!this.token || this.token.until <= now) {
      const t = await clientToken(this.o, { dpop: this.proof("POST", this.o.tokenUrl) });
      // Asked again half a minute before it ends.
      this.token = { value: t.access_token, until: now + (t.expires_in - 30) * 1000 };
    }
    const { value } = this.token;
    return {
      authorization: `DPoP ${value}`,
      dpop: this.proof(c.method.toUpperCase(), c.url, value),
    };
  }
}

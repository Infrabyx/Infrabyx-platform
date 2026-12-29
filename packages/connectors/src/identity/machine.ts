// One product asks another (PR-OH-48 part 2; owner answer #391; R1-D-738). `MachineAsker` is the side
// that asks: it signs in with an assertion of its own KMS key and signs each call. `MachineGuard` is
// the side that is asked: it takes a token of its own identity provider together with the proof of
// the call, and hands out who asks, with which right and for which company. Whether that company
// agreed is the list of links (`ProductLinks` in `tenancy`). Off until both sides set it up.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import {
  isMachineRight,
  MACHINE_CALL_HEADER,
  MACHINE_COMPANY,
  MACHINE_RIGHT_PRODUCTS,
  machineTokenAudience,
  type MachineCall,
  type MachineClient,
  type MachineRight,
} from "@infrabyx/contracts/machine";
import {
  JwksCache,
  signMachineAssertion,
  signMachineCall,
  verifyJwt,
  verifyMachineCall,
  type MachineKey,
  type PublicJwk,
  type ReplayStore,
} from "@infrabyx/crypto";
import type { createEgress } from "../core/http.js";
import { keycloakEgress } from "./keycloak.js";

type Egress = ReturnType<typeof createEgress>;

/** A token of a machine lives for at most this long (Ecosystem Spec §3.6). */
export const MACHINE_TOKEN_MAX_SECONDS = 600;

/** A token by client credentials with an assertion of the caller's own KMS key. */
export async function clientToken(
  o: MachineKey & { issuer: string; tokenUrl: string; clientId: string; egress: Egress },
  headers: Record<string, string> = {},
): Promise<{ access_token: string; expires_in: number }> {
  const r = await o.egress(o.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: o.clientId,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: await signMachineAssertion(o, {
        clientId: o.clientId,
        audience: o.issuer,
      }),
    }).toString(),
  });
  if (r.status !== 200)
    throw new PortError("IPB-PORT-002", "IDENTITY", {
      adapter: "machine",
      detail: `the token endpoint answered ${r.status}`,
      meta: { reason: r.status === 400 || r.status === 401 ? "refused" : "away" },
    });
  const { access_token, expires_in } = r.json<{ access_token?: unknown; expires_in?: unknown }>();
  if (typeof access_token !== "string" || typeof expires_in !== "number")
    throw new PortError("IPB-PORT-002", "IDENTITY", {
      adapter: "machine",
      detail: "the token endpoint answered without a token",
    });
  return { access_token, expires_in };
}

export interface MachineAskerOptions extends MachineKey {
  /** The issuer of the product that is asked, such as `https://id.example.org/realms/hub`. */
  issuer: string;
  tokenUrl: string;
  /** The audience of its API. */
  audience: string;
  clientId: string;
  right: MachineRight;
  /** Reaches `tokenUrl` only (`createEgress`). */
  egress: Egress;
}

export class MachineAsker {
  private token: { value: string; until: number } | null = null;

  constructor(private readonly o: MachineAskerOptions) {
    if (!isMachineRight(o.right)) throw new RangeError("right: not one that a product may have");
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > this.now()) return this.token.value;
    const t = await clientToken(this.o);
    // Asked again half a minute before it ends.
    this.token = { value: t.access_token, until: this.now() + (t.expires_in - 30) * 1000 };
    return t.access_token;
  }

  /** The two headers of one call. Make them anew for every try: a proof is used once. */
  async headers(c: {
    company: string;
    method: string;
    /** Path and query, exactly as you send them. */
    path: string;
    body?: Uint8Array;
  }): Promise<Record<string, string>> {
    if (!MACHINE_COMPANY.test(c.company)) throw new RangeError("company: an id, never a name");
    const accessToken = await this.accessToken();
    const { clientId, audience, right } = this.o;
    return {
      authorization: `Bearer ${accessToken}`,
      [MACHINE_CALL_HEADER]: await signMachineCall(this.o, {
        ...c,
        clientId,
        audience: machineTokenAudience(audience),
        right,
        accessToken,
      }),
    };
  }
}

export interface MachineGuardOptions {
  /** Your own issuer and its keys. */
  issuer: string;
  jwksUrl: string;
  egress: Egress;
  audience: string;
  /** The products that may ask, each with its public keys. Without an entry nobody gets in. */
  clients: ReadonlyArray<MachineClient & { keys: readonly PublicJwk[] }>;
  /** Shared by all instances: `PostgresReplayStore` or the like. */
  replay: ReplayStore;
  now?: () => number;
}

/** What a server hands over from a request. */
export interface MachineRequest {
  authorization: string | undefined;
  /** The value of `MACHINE_CALL_HEADER`. */
  call: string | undefined;
  method: string;
  path: string;
  body?: Uint8Array;
}

export class MachineGuard {
  private readonly jwks: JwksCache;
  private readonly clients: ReadonlyMap<string, MachineGuardOptions["clients"][number]>;

  constructor(private readonly o: MachineGuardOptions) {
    for (const c of o.clients) {
      if (!isMachineRight(c.right)) throw new RangeError(`${c.clientId}: no such right`);
      if (!MACHINE_RIGHT_PRODUCTS[c.right].includes(c.product))
        throw new RangeError(`${c.product} may not have ${c.right}: the owner decides that`);
      if (!c.keys.length) throw new RangeError(`${c.clientId}: give its public key`);
    }
    this.clients = new Map(o.clients.map((c) => [c.clientId, c]));
    if (this.clients.size !== o.clients.length) throw new RangeError("clients: one is named twice");
    this.jwks = new JwksCache({
      fetchJwks: async () => {
        const r = await o.egress(o.jwksUrl);
        if (r.status !== 200) throw new Error(`JWKS answered ${r.status}`);
        return r.json<{ keys: unknown[] }>();
      },
      ...(o.now ? { now: o.now } : {}),
    });
  }

  /** For a route that names this right. IPB-IDN-001 for a bad sign-in, IPB-SEC-005 for a right it lacks. */
  async verify(r: MachineRequest, right: MachineRight): Promise<MachineCall> {
    const token = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(r.authorization ?? "")?.[1];
    if (!token || !r.call) throw signIn("no token, or no proof of the call");
    const audience = machineTokenAudience(this.o.audience);
    const { claims } = await verifyJwt(
      token,
      {
        issuer: this.o.issuer,
        audience,
        algorithms: ["ES256"],
        resolveKey: this.jwks.resolveKey,
        clockSkewSeconds: 30,
      },
      this.o.now?.() ?? Date.now(),
    );
    const { iat, exp } = claims;
    if (typeof iat !== "number" || exp - iat > MACHINE_TOKEN_MAX_SECONDS)
      throw signIn("the token lives too long");
    const client = typeof claims.azp === "string" ? this.clients.get(claims.azp) : undefined;
    if (!client || claims.right !== client.right) throw signIn("no such client");
    const call = await verifyMachineCall(
      r.call,
      {
        clientId: client.clientId,
        audience,
        right: client.right,
        method: r.method,
        path: r.path,
        ...(r.body ? { body: r.body } : {}),
        accessToken: token,
      },
      { keys: client.keys, replay: this.o.replay, ...(this.o.now ? { now: this.o.now } : {}) },
    );
    if (client.right !== right)
      throw new IpbError("IPB-SEC-005", {
        detail: "this route needs another right",
        meta: { refusal: "machine_right" },
      });
    if (!MACHINE_COMPANY.test(call.company)) throw signIn("company");
    return { clientId: client.clientId, product: client.product, right: client.right, ...call };
  }
}

export const signIn = (detail: string, reason = "machine_sign_in") =>
  new IpbError("IPB-IDN-001", { detail, meta: { reason } });

export interface KeycloakClientTarget {
  baseUrl: string;
  realm: string;
  masterAdmin: { username: string; password: string };
  /** The audience of the API that is asked, as in `KeycloakRealmSpec.audience`. */
  audience: string;
  /** Its public keys (`machinePublicJwk`), the new one beside the old one while a key changes. */
  keys: readonly PublicJwk[];
  /** `false` closes it: no new token from then on. */
  enabled: boolean;
  allowLoopbackHttp?: boolean;
  /** Tests only: recorded HTTP fixtures. */
  fetchImpl?: typeof fetch;
}

export interface KeycloakMachineClientOptions extends KeycloakClientTarget {
  client: MachineClient;
}

/**
 * Creates or changes the client of a product that may ask, in the realm of the product that is asked.
 * It has no secret, no sign-in page and no role: only a signed assertion (ES256, 60 seconds, used
 * once) gets a token, for one right and five minutes. A deploy job runs it.
 */
export async function applyKeycloakMachineClient(o: KeycloakMachineClientOptions): Promise<void> {
  const { clientId, product, right } = o.client;
  if (!isMachineRight(right) || !MACHINE_RIGHT_PRODUCTS[right].includes(product))
    throw new RangeError(`${product} may not have ${right}: the owner decides that`);
  await applyKeycloakClient(o, { clientId, name: `${product} asks`, claims: { right } });
}

/** One client without a secret: its keys, its claims, and what binds its tokens. */
export async function applyKeycloakClient(
  o: KeycloakClientTarget,
  c: {
    clientId: string;
    name: string;
    claims: Readonly<Record<string, string>>;
    attributes?: Readonly<Record<string, string>>;
  },
): Promise<void> {
  if (!o.keys.length || o.keys.some((k) => k.kty !== "EC" || k.crv !== "P-256" || "d" in k))
    throw new RangeError("keys: EC P-256 public keys");
  const base = o.baseUrl.replace(/\/$/, "");
  const egress = keycloakEgress(base, o.allowLoopbackHttp, o.fetchImpl);
  const answer = async (url: string, init: Parameters<Egress>[1], ok: readonly number[]) => {
    const r = await egress(url, init);
    if (!ok.includes(r.status))
      throw new PortError("IPB-PORT-002", "IDENTITY", {
        adapter: "keycloak",
        detail: `${init?.method ?? "GET"} for the machine client answered ${r.status}`,
      });
    return r;
  };
  const t = await answer(
    `${base}/realms/master/protocol/openid-connect/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        ...o.masterAdmin,
      }).toString(),
    },
    [200],
  );
  const headers = {
    authorization: `Bearer ${t.json<{ access_token: string }>().access_token}`,
    "content-type": "application/json",
  };
  const clients = `${base}/admin/realms/${encodeURIComponent(o.realm)}/clients`;
  const mapper = (name: string, protocolMapper: string, config: Record<string, string>) => ({
    name,
    protocol: "openid-connect",
    protocolMapper,
    config: { "access.token.claim": "true", "id.token.claim": "false", ...config },
  });
  const rep = {
    clientId: c.clientId,
    name: c.name,
    enabled: o.enabled,
    protocol: "openid-connect",
    publicClient: false,
    clientAuthenticatorType: "client-jwt",
    standardFlowEnabled: false,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: true,
    fullScopeAllowed: false,
    redirectUris: [],
    webOrigins: [],
    defaultClientScopes: [],
    optionalClientScopes: [],
    attributes: {
      "use.jwks.url": "false",
      "use.jwks.string": "true",
      "jwks.string": JSON.stringify({ keys: o.keys }),
      "token.endpoint.auth.signing.alg": "ES256",
      "access.token.signed.response.alg": "ES256",
      "access.token.lifespan": "300",
      "client_credentials.use_refresh_token": "false",
      ...c.attributes,
    },
    protocolMappers: [
      mapper("audience", "oidc-audience-mapper", {
        "included.custom.audience": machineTokenAudience(o.audience),
      }),
      ...Object.entries(c.claims).map(([name, value]) =>
        mapper(name, "oidc-hardcoded-claim-mapper", {
          "claim.name": name,
          "claim.value": value,
          "jsonType.label": "String",
        }),
      ),
    ],
  };
  const found = (
    await answer(`${clients}?clientId=${encodeURIComponent(c.clientId)}`, { headers }, [200])
  ).json<Array<{ id: string; clientId: string; clientAuthenticatorType?: string }>>();
  const old = found.find((x) => x.clientId === c.clientId);
  if (old && old.clientAuthenticatorType !== "client-jwt")
    throw new RangeError(`${c.clientId} is a client of another kind: choose another id`);
  if (old)
    // Its mappers are not taken over by a PUT, and a right or an audience may have changed.
    await answer(`${clients}/${old.id}`, { method: "DELETE", headers }, [204]);
  await answer(clients, { method: "POST", headers, body: JSON.stringify(rep) }, [201]);
}

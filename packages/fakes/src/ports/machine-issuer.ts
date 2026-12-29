// The stand-in for the identity provider of a product that is asked (PR-OH-48 part 2; R1-D-738): a token
// endpoint and a JWKS, in memory, with the rules of the real one: an assertion signed by a known key,
// ES256, at most 60 seconds, used once. Also for callers with a bound token (PR-FBX-940; R1-D-753). For tests and local work, never for a deployment.
import {
  machineTokenAudience,
  type BoundClient,
  type MachineClient,
} from "@infrabyx/contracts/machine";
import {
  derToJose,
  kmsRegulatedSigner,
  LocalKms,
  machinePublicJwk,
  MemoryReplayStore,
  randomBytes,
  toBase64Url,
  verifyDpopProof,
  verifyJwt,
  type PublicJwk,
} from "@infrabyx/crypto";

export class FakeMachineIssuer {
  readonly issuer = "https://machine-issuer.example";
  readonly tokenUrl = `${this.issuer}/token`;
  readonly jwksUrl = `${this.issuer}/certs`;
  /** How long a token lives, in seconds. */
  lifetime = 300;
  /** Switch a client off by its id. */
  readonly closed = new Set<string>();

  private readonly key: { kms: LocalKms; keyId: string };
  private readonly replay: MemoryReplayStore;

  constructor(
    private readonly o: {
      audience: string;
      clients: ReadonlyArray<MachineClient & { keys: readonly PublicJwk[] }>;
      /**
       * Callers from outside. With `x5tS256` their token is bound to that certificate, as if they had
       * reached the token endpoint with it; without, to the key of their DPoP proof.
       */
      bound?: ReadonlyArray<BoundClient & { keys: readonly PublicJwk[]; x5tS256?: string }>;
      now?: () => number;
    },
  ) {
    this.key = { kms: new LocalKms(), keyId: "local:sign:fake-machine-issuer" };
    this.replay = new MemoryReplayStore(() => new Date(this.now()));
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  /** For `createEgress({ fetchImpl })`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === this.jwksUrl) return Response.json({ keys: [await machinePublicJwk(this.key)] });
    if (url !== this.tokenUrl) return new Response(null, { status: 404 });
    const token = await this.token(
      new URLSearchParams(String(init?.body ?? "")),
      new Headers(init?.headers).get("dpop"),
    );
    return token
      ? Response.json({
          access_token: token.value,
          expires_in: this.lifetime,
          token_type: token.type,
        })
      : Response.json({ error: "invalid_client" }, { status: 401 });
  };

  /** What the token says beside who has it, or null when nobody may have one. */
  private async about(clientId: string | null, dpop: string | null) {
    const one = this.o.clients.find((c) => c.clientId === clientId);
    if (one) return { ...one, type: "Bearer", claims: { right: one.right } };
    const c = this.o.bound?.find((x) => x.clientId === clientId);
    if (!c) return null;
    const claims = {
      party: c.product,
      tenant: c.tenantId,
      company: c.company,
      rights: c.rights.join(" "),
    };
    if (c.x5tS256)
      return { ...c, type: "Bearer", claims: { ...claims, cnf: { "x5t#S256": c.x5tS256 } } };
    const p = await verifyDpopProof(dpop ?? "", {
      method: "POST",
      url: this.tokenUrl,
      replay: this.replay,
      now: new Date(this.now()),
    });
    return p.ok ? { ...c, type: "DPoP", claims: { ...claims, cnf: { jkt: p.jkt } } } : null;
  }

  private async token(
    form: URLSearchParams,
    dpop: string | null,
  ): Promise<{ value: string; type: string } | null> {
    const client = await this.about(form.get("client_id"), dpop);
    if (!client || this.closed.has(client.clientId)) return null;
    if (form.get("grant_type") !== "client_credentials") return null;
    try {
      const { claims } = await verifyJwt(
        form.get("client_assertion") ?? "",
        {
          issuer: client.clientId,
          audience: this.issuer,
          algorithms: ["ES256"],
          resolveKey: async (kid) => client.keys.find((k) => k.kid === kid),
          clockSkewSeconds: 0,
        },
        this.now(),
      );
      const { sub, iat, exp, jti } = claims;
      if (sub !== client.clientId || typeof iat !== "number" || exp - iat > 60) return null;
      if (typeof jti !== "string" || !(await this.replay.claim(jti, new Date(exp * 1000))))
        return null;
    } catch {
      return null;
    }
    const { kid, sign } = await kmsRegulatedSigner(this.key.kms, this.key.keyId);
    const iat = Math.floor(this.now() / 1000);
    const part = (v: object) => toBase64Url(new TextEncoder().encode(JSON.stringify(v)));
    const input = `${part({ alg: "ES256", typ: "JWT", kid })}.${part({
      iss: this.issuer,
      aud: machineTokenAudience(this.o.audience),
      azp: client.clientId,
      ...client.claims,
      iat,
      exp: iat + this.lifetime,
      jti: toBase64Url(randomBytes(16)),
    })}`;
    const value = `${input}.${toBase64Url(derToJose(await sign(new TextEncoder().encode(input))))}`;
    return { value, type: client.type };
  }
}

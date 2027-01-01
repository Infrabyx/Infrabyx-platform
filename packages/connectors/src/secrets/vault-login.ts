// The Kubernetes service-account login of Vault and OpenBao, shared by the SECRETS adapter `vault`
// and the KMS adapter `vault-transit` (PR-FBX-110). The client token lives in this closure only: it
// is never logged and no error carries it, the service-account token or a response body.
import { readFile } from "node:fs/promises";
import { PortError } from "@infrabyx/contracts/errors";
import type { EgressResponse } from "../core/http.js";

export type VaultAuth =
  | { kind: "token"; token: string }
  | { kind: "kubernetes"; role: string; mount?: string; jwtPath?: string };

/** Asked for the token at each call, so a token that is renewed needs no new start (PR-OH-55). */
export interface VaultTokenProvider {
  kind: "token-provider";
  token: () => Promise<string>;
}

export interface VaultLoginOptions {
  port: string;
  adapter: string;
  address: string;
  namespace?: string;
  auth: Extract<VaultAuth, { kind: "kubernetes" }>;
  /** The adapter's own egress client, so the login keeps to its allow-list. */
  egress: (url: string, init?: RequestInit) => Promise<EgressResponse>;
}

const JWT_PATH = "/var/run/secrets/kubernetes.io/serviceaccount/token";
/** Log in again this long before the token ends, or at half its life when it is shorter-lived. */
const EARLY_MS = 60_000;
/** A 403 on a token this old may mean it was revoked; on a newer one it is the policy's answer. */
const RECHECK_AFTER_MS = 60_000;

/**
 * Sends one authenticated request. The login happens on first use and again before the token ends;
 * concurrent calls share one login, and a failed login is not kept. When Vault answers 403 to a
 * token over a minute old, the request is sent once more with a new token (Vault did nothing).
 */
export function vaultKubernetesLogin(
  o: VaultLoginOptions,
): (send: (token: string) => Promise<EgressResponse>) => Promise<EgressResponse> {
  let held: { token: string; since: number; until: number } | null = null;
  let inflight: Promise<string> | null = null;

  const refused = (code: "IPB-PORT-001" | "IPB-PORT-002", detail: string) =>
    new PortError(code, o.port, { adapter: o.adapter, detail });

  const login = async (): Promise<string> => {
    // Read at each login: Kubernetes replaces the file before the token in it ends.
    const jwt = await readFile(o.auth.jwtPath ?? JWT_PATH, "utf8").then(
      (t) => t.trim(),
      () => "",
    );
    if (!jwt) throw refused("IPB-PORT-001", "the Kubernetes service-account token is not readable");
    const since = Date.now();
    const r = await o.egress(
      `${o.address.replace(/\/$/, "")}/v1/auth/${o.auth.mount ?? "kubernetes"}/login`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(o.namespace ? { "X-Vault-Namespace": o.namespace } : {}),
        },
        body: JSON.stringify({ role: o.auth.role, jwt }),
      },
    );
    if (r.status !== 200)
      throw refused(
        r.status === 400 || r.status === 403 ? "IPB-PORT-001" : "IPB-PORT-002",
        `the Kubernetes login answered ${r.status}`,
      );
    let auth: { client_token?: unknown; lease_duration?: unknown } | null | undefined;
    try {
      auth = r.json<{ auth?: typeof auth } | null>()?.auth;
    } catch {
      auth = undefined; // the parser's message quotes the body
    }
    const token = auth?.client_token;
    if (typeof token !== "string" || token === "")
      throw refused("IPB-PORT-002", "the Kubernetes login gave no token");
    const life = typeof auth?.lease_duration === "number" ? auth.lease_duration * 1000 : 0;
    held = { token, since, until: since + life - Math.min(EARLY_MS, life / 2) };
    return token;
  };

  const token = async (): Promise<string> => {
    if (held && Date.now() < held.until) return held.token;
    inflight ??= login().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return async (send) => {
    const used = await token();
    const r = await send(used);
    if (r.status !== 403) return r;
    if (held?.token === used) {
      if (Date.now() - held.since < RECHECK_AFTER_MS) return r;
      held = null;
    }
    const next = await token();
    return next === used ? r : send(next);
  };
}

/** How an adapter sends an authenticated request, for each kind of `auth`. */
export function vaultAuthed(
  o: Omit<VaultLoginOptions, "auth"> & { auth: VaultAuth | VaultTokenProvider },
): ReturnType<typeof vaultKubernetesLogin> {
  const { auth, ...rest } = o;
  if (auth.kind === "kubernetes") return vaultKubernetesLogin({ ...rest, auth });
  if (auth.kind === "token") return async (send) => send(auth.token);
  return async (send) => {
    // What the provider throws may quote the token or its file, so it goes no further.
    const token = await auth.token().then(
      (t) => (typeof t === "string" ? t.trim() : ""),
      () => "",
    );
    if (!token)
      throw new PortError("IPB-PORT-001", o.port, {
        adapter: o.adapter,
        detail: "the token provider gave no token",
      });
    return send(token);
  };
}

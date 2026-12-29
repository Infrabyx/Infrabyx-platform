import { beforeAll, describe, expect, it } from "vitest";
import { LocalKms } from "./local-kms.js";
import {
  machinePublicJwk,
  signMachineAssertion,
  signMachineCall,
  verifyMachineCall,
  type MachineCallClaims,
} from "./machine-assertion.js";
import { verifyJwt, type PublicJwk } from "./jwt.js";
import { MemoryReplayStore } from "./regulated-jws.js";

const T = Date.parse("2026-12-29T12:00:00Z");
const kms = new LocalKms();
const key = { kms, keyId: "local:sign:machine-one", now: () => T };
const other = { kms, keyId: "local:sign:machine-two", now: () => T };
const call: MachineCallClaims = {
  clientId: "fx-directory",
  audience: "https://hub.example.org",
  right: "directory.professional:read",
  company: "tnt_acme",
  method: "GET",
  path: "/v1/directory/professionals?state=KA",
  accessToken: "token-one",
};
let keys: PublicJwk[];
const check = async (
  proof: string,
  over: Partial<MachineCallClaims> = {},
  o: { now?: number; keys?: PublicJwk[]; replay?: MemoryReplayStore } = {},
) => {
  const { company: _company, ...c } = { ...call, ...over };
  return verifyMachineCall(proof, c, {
    keys: o.keys ?? keys,
    replay: o.replay ?? new MemoryReplayStore(() => new Date(T)),
    now: () => o.now ?? T,
  }).then(
    (r) => r.company,
    (e: { meta?: { reason?: string } }) => `refused: ${e.meta?.reason}`,
  );
};

beforeAll(async () => {
  keys = [(await machinePublicJwk(key)) as unknown as PublicJwk];
});

describe("the assertion of a product (owner answer #391)", () => {
  it("is ES256, names the client twice and the issuer, and lives 60 seconds", async () => {
    const a = await signMachineAssertion(key, { clientId: "fx", audience: "https://id.example" });
    const b = await signMachineAssertion(key, { clientId: "fx", audience: "https://id.example" });
    const { header, claims } = await verifyJwt(
      a,
      {
        issuer: "fx",
        audience: "https://id.example",
        algorithms: ["ES256"],
        resolveKey: async (kid) => keys.find((k) => k.kid === kid),
      },
      T,
    );
    expect(header).toMatchObject({ alg: "ES256", typ: "JWT" });
    expect(claims).toMatchObject({ iss: "fx", sub: "fx", iat: T / 1000, exp: T / 1000 + 60 });
    expect(a).not.toBe(b);
    // It is no proof of a call.
    expect(await check(a, { clientId: "fx", audience: "https://id.example" })).toBe("refused: typ");
  });

  it("the proof of a call holds for that call alone, once, for a minute", async () => {
    const p = await signMachineCall(key, call);
    expect(await check(p)).toBe("tnt_acme");
    expect(await check(p, { method: "POST" })).toBe("refused: htm");
    expect(await check(p, { path: "/v1/directory/professionals" })).toBe("refused: path");
    expect(await check(p, { right: "directory.professional:write" })).toBe("refused: right");
    expect(await check(p, { accessToken: "token-two" })).toBe("refused: ath");
    expect(await check(p, { body: new Uint8Array([1]) })).toBe("refused: body");
    expect(await check(p, { audience: "https://else.example" })).toBe("refused: aud");
    expect(await check(p, { clientId: "somebody" })).toBe("refused: iss");
    expect(await check(p, {}, { now: T + 91_000 })).toBe("refused: exp");
    const replay = new MemoryReplayStore(() => new Date(T));
    expect(await check(p, {}, { replay })).toBe("tnt_acme");
    expect(await check(p, {}, { replay })).toBe("refused: replay");
  });

  it("refuses another key, a changed company and a longer life", async () => {
    const forged = await signMachineCall(other, call);
    expect(await check(forged)).toBe("refused: key_unknown");
    const two = (await machinePublicJwk(other)) as unknown as PublicJwk;
    expect(await check(forged, {}, { keys: [{ ...keys[0]!, kid: two.kid! }] })).toBe(
      "refused: signature",
    );
    const [h, b, s] = (await signMachineCall(key, call)).split(".") as [string, string, string];
    const c = JSON.parse(Buffer.from(b, "base64url").toString()) as Record<string, unknown>;
    const again = (o: object) =>
      `${h}.${Buffer.from(JSON.stringify({ ...c, ...o })).toString("base64url")}.${s}`;
    expect(await check(again({ company: "tnt_other" }))).toBe("refused: signature");
  });
});

// One product asks another (owner answer #391; R1-D-738), against the stand-in of the identity provider.
import { MACHINE_CALL_HEADER, type MachineRight } from "@infrabyx/contracts/machine";
import {
  LocalKms,
  machinePublicJwk,
  MemoryReplayStore,
  signMachineCall,
  type PublicJwk,
} from "@infrabyx/crypto";
import { FakeMachineIssuer } from "@infrabyx/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { createEgress } from "../../core/http.js";
import { MachineAsker, MachineGuard, type MachineRequest } from "../machine.js";

const RIGHT: MachineRight = "directory.professional:read";
const AUDIENCE = "hub-api";
const key = { kms: new LocalKms(), keyId: "local:sign:finbyx-machine" };
const client = { clientId: "fx-directory", product: "FINBYX", right: RIGHT };
let clock: number;
let keys: PublicJwk[];
let idp: FakeMachineIssuer;
let asker: MachineAsker;
let guard: MachineGuard;
let tokens: number;
const now = () => clock;
const egress = () =>
  createEgress({
    port: "IDENTITY",
    adapter: "machine",
    allow: ["machine-issuer.example"],
    fetchImpl: async (input, init) => {
      if (String(input) === idp.tokenUrl) tokens++;
      return idp.fetch(input, init);
    },
  });
const q = { company: "tnt_acme", method: "GET", path: "/v1/directory/professionals?state=KA" };
const request = async (over: Partial<MachineRequest> = {}): Promise<MachineRequest> => {
  const h = await asker.headers(q);
  return {
    authorization: h.authorization,
    call: h[MACHINE_CALL_HEADER],
    method: q.method,
    path: q.path,
    ...over,
  };
};
const reason = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { code?: string; meta?: { reason?: string; refusal?: string } }) =>
      `${e.code} ${e.meta?.reason ?? e.meta?.refusal}`,
  );

beforeEach(async () => {
  clock = Date.parse("2026-12-29T12:00:00Z");
  tokens = 0;
  keys = [(await machinePublicJwk(key)) as unknown as PublicJwk];
  idp = new FakeMachineIssuer({ audience: AUDIENCE, clients: [{ ...client, keys }], now });
  asker = new MachineAsker({
    ...key,
    issuer: idp.issuer,
    tokenUrl: idp.tokenUrl,
    audience: AUDIENCE,
    clientId: client.clientId,
    right: RIGHT,
    egress: egress(),
    now,
  });
  guard = new MachineGuard({
    issuer: idp.issuer,
    jwksUrl: idp.jwksUrl,
    egress: egress(),
    audience: AUDIENCE,
    clients: [{ ...client, keys }],
    replay: new MemoryReplayStore(() => new Date(clock)),
    now,
  });
});

describe("one product asks another", () => {
  it("shows who asks, with which right and for which company; a token is used until its end", async () => {
    expect(await guard.verify(await request(), RIGHT)).toEqual({
      ...client,
      company: "tnt_acme",
      callId: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
    });
    await guard.verify(await request(), RIGHT);
    expect(tokens).toBe(1);
    clock += 271_000;
    await guard.verify(await request(), RIGHT);
    expect(tokens).toBe(2);
  });

  it("refuses a call twice, another call, and a token without a proof", async () => {
    const r = await request();
    await guard.verify(r, RIGHT);
    expect(await reason(guard.verify(r, RIGHT))).toBe("IPB-IDN-001 replay");
    expect(await reason(guard.verify(await request({ path: "/v1/other" }), RIGHT))).toBe(
      "IPB-IDN-001 path",
    );
    for (const bad of [{ call: undefined }, { authorization: undefined }, { authorization: "x" }])
      expect(await reason(guard.verify(await request(bad), RIGHT))).toBe(
        "IPB-IDN-001 machine_sign_in",
      );
  });

  it("refuses a stolen token with the proof of another key, and a token that lives too long", async () => {
    const r = await request();
    const accessToken = r.authorization!.slice(7);
    const call = await signMachineCall(
      { kms: key.kms, keyId: "local:sign:somebody-else", now },
      {
        ...q,
        clientId: client.clientId,
        audience: `${AUDIENCE}#machine`,
        right: RIGHT,
        accessToken,
      },
    );
    expect(await reason(guard.verify({ ...r, call }, RIGHT))).toBe("IPB-IDN-001 key_unknown");
    clock += 300_000;
    idp.lifetime = 601;
    expect(await reason(guard.verify(await request(), RIGHT))).toBe("IPB-IDN-001 machine_sign_in");
  });

  it("a client that is switched off gets no token", async () => {
    idp.closed.add(client.clientId);
    expect(await reason(asker.headers(q))).toBe("IPB-PORT-002 refused");
  });

  it("no other product and no other right can be set up", () => {
    const o = {
      issuer: idp.issuer,
      jwksUrl: idp.jwksUrl,
      egress: egress(),
      audience: AUDIENCE,
      replay: new MemoryReplayStore(),
    };
    const make = (c: object) => () =>
      new MachineGuard({ ...o, clients: [{ ...client, keys, ...c }] });
    expect(make({ product: "UDOFIN" })).toThrow(/the owner decides/);
    expect(make({ right: "directory.professional:write" })).toThrow(/no such right/);
    expect(make({ keys: [] })).toThrow(/public key/);
  });

  it("a company is named by its id", async () => {
    await expect(asker.headers({ ...q, company: "Acme Ltd" })).rejects.toThrow(/an id/);
  });
});

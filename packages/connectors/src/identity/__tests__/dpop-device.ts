// Test-only customer device: the DPoP proofs (RFC 9449) a mobile app makes, from
// `@infrabyx/crypto/dpop-test` (PR-FBX-906, R1-D-454), in the call shape these suites use.
import { dpopTestDevice, type DpopTestDevice } from "@infrabyx/crypto/dpop-test";

export interface TestDevice {
  jwk: DpopTestDevice["jwk"];
  /** A proof for one request; `accessToken` adds `ath`. */
  proof(htm: string, htu: string, o?: { accessToken?: string; iat?: number }): string;
}

export function testDevice(): TestDevice {
  const d = dpopTestDevice();
  return {
    jwk: d.jwk,
    proof: (htm, htu, o = {}) =>
      d.proof({
        htm,
        htu,
        ...(o.accessToken !== undefined ? { accessToken: o.accessToken } : {}),
        ...(o.iat !== undefined ? { iat: o.iat } : {}),
      }),
  };
}

/** A sender that keeps the last code per login, as the customer's phone would. */
export function capturingSender() {
  const inbox = new Map<string, string>();
  const sent: Array<{ channel: string; idempotencyKey: string }> = [];
  return {
    inbox,
    sent,
    sender: {
      async send(m: { to: string; code: string; channel: string; idempotencyKey: string }) {
        inbox.set(m.to, m.code);
        sent.push({ channel: m.channel, idempotencyKey: m.idempotencyKey });
      },
    },
  };
}

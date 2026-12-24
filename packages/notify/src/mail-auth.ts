// What the receiving mail server found out about a sender (RFC 8601 `Authentication-Results`), for a
// mailbox (PR-OH-38; R1-D-621). Anybody can write such a header into a message, so it is believed only
// when it stands above every other one and names the server that the product has named. The receiving
// server writes its own at the top.
import type { InboundAuthResult, InboundEmail } from "@infrabyx/contracts/ports";

export type MailAuth = InboundEmail["auth"];

const RESULT: Readonly<Record<string, InboundAuthResult>> = {
  pass: "pass",
  fail: "fail",
  temperror: "error",
  permerror: "error",
};

/** The header's parts between `;`, without comments, quotes read as RFC 5322 has them; null if broken. */
function parts(value: string): string[] | null {
  const out = [""];
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    let c = value[i]!;
    const escaped = c === "\\" && (quoted || depth > 0);
    if (escaped) c = value[++i] ?? "";
    if (!escaped) {
      if (quoted ? c === '"' : c === '"' && depth === 0) {
        quoted = !quoted;
        continue;
      }
      if (!quoted && c === "(") depth++;
      if (!quoted && c === ")") {
        if (--depth < 0) return null;
        out[out.length - 1] += " ";
        continue;
      }
      if (!quoted && depth === 0 && c === ";") {
        out.push("");
        continue;
      }
    }
    if (depth > 0) continue;
    // What stands in quotes is one word and never a separator.
    out[out.length - 1] += quoted && /[\s;=]/.test(c) ? "_" : c;
  }
  return depth === 0 && !quoted ? out.map((p) => p.trim()) : null;
}

/**
 * The verdicts of `server` on a message whose sender's address is of `domain`, or null when `server` has
 * not spoken: null is "unknown" and never a pass.
 */
export function mailAuth(
  headers: readonly { key: string; value: string }[],
  server: string | undefined,
  domain: string,
): MailAuth | null {
  const top = headers.find((h) => h.key === "authentication-results");
  if (!server || !top) return null;
  const [first, ...results] = parts(top.value) ?? [];
  // The name may be followed by a version.
  if (first?.split(/\s+/)[0]?.toLowerCase() !== server.toLowerCase()) return null;
  const said: Record<"spf" | "dkim" | "dmarc", Set<InboundAuthResult>> = {
    spf: new Set(),
    dkim: new Set(),
    dmarc: new Set(),
  };
  for (const r of results) {
    const words = r.toLowerCase().split(/\s*=\s*|\s+/);
    const method = words[0]?.split("/")[0];
    if (method !== "spf" && method !== "dkim" && method !== "dmarc") continue;
    const of = (name: string) => {
      const i = words.indexOf(name, 2);
      return i < 0 ? undefined : words[i + 1];
    };
    const result = RESULT[words[1] ?? ""] ?? "none";
    if (method === "spf") said.spf.add(result);
    if (method === "dkim") {
      const by = of("header.d") ?? of("header.i")?.split("@").at(-1);
      // A signature by somebody else says nothing about this sender.
      if (by === domain) said.dkim.add(result);
    }
    if (method === "dmarc") {
      const from = of("header.from")?.split("@").at(-1);
      said.dmarc.add(from !== undefined && from !== domain ? "none" : result);
    }
  }
  /** Two answers that differ are no answer. */
  const only = (s: Set<InboundAuthResult>) => (s.size > 1 ? "error" : ([...s][0] ?? "none"));
  return {
    spf: only(said.spf),
    // One good signature of the sender's own domain is enough (RFC 6376 §6.1).
    dkimAligned: said.dkim.has("pass") ? "pass" : only(said.dkim),
    dmarc: only(said.dmarc),
  };
}

// The release job's search of the public signing log (PR-EQ-044, R1-D-577), without a network.
import { describe, expect, it } from "vitest";
import { attestUntilFound, changelogSection, entryOf, lookUp } from "./attest-packages.mjs";

const leaf = "a".repeat(64);
const sha256 = "c".repeat(64);
const bundle = (logIndex = "4561703687", body = "Ym9keQ==") => ({
  verificationMaterial: { tlogEntries: [{ logIndex, canonicalizedBody: body }] },
});
const answer = (value, status = 200) => ({
  ok: status === 200,
  status,
  json: async () => value,
});
const log =
  ({ entries = { [leaf]: { body: "Ym9keQ==" } }, ids = [`${"1".repeat(16)}${leaf}`], status }) =>
  async (url, init) => {
    if (url.endsWith("/api/v1/index/retrieve")) {
      expect(JSON.parse(init.body)).toEqual({ hash: `sha256:${sha256}` });
      return answer(ids, status);
    }
    expect(url).toBe("https://rekor.sigstore.dev/api/v1/log/entries?logIndex=4561703687");
    return answer(entries, status);
  };

describe("PR-EQ-044 every published tarball is found in the public signing log", () => {
  it("accepts an entry that the log holds and a search by SHA-256 finds", async () => {
    expect(await lookUp({ bundle: bundle(), sha256, fetchImpl: log({}) })).toBeNull();
  });

  it("reports an entry that is in the log but that the search does not find", async () => {
    for (const ids of [[], [`${"1".repeat(16)}${"b".repeat(64)}`], {}]) {
      const miss = await lookUp({ bundle: bundle(), sha256, fetchImpl: log({ ids }) });
      expect(miss).toEqual({
        lost: true,
        reason: "a search by SHA-256 does not find entry 4561703687",
      });
    }
  });

  it("reports another entry at the bundle's index, and a log that refuses or does not answer", async () => {
    const other = log({ entries: { [leaf]: { body: "b3RoZXI=" } } });
    expect(await lookUp({ bundle: bundle(), sha256, fetchImpl: other })).toMatchObject({
      lost: false,
    });
    expect(await lookUp({ bundle: bundle(), sha256, fetchImpl: log({ status: 500 }) })).toEqual({
      lost: false,
      reason: "the log answered HTTP 500",
    });
    const down = async () => {
      throw new Error("no route");
    };
    expect(await lookUp({ bundle: bundle(), sha256, fetchImpl: down })).toEqual({
      lost: false,
      reason: "no route",
    });
  });

  it("refuses a bundle without a log entry", () => {
    expect(() => entryOf({ verificationMaterial: {} })).toThrow("carries no log entry");
    expect(() => entryOf(bundle("4 or 1=1"))).toThrow("carries no log entry");
  });

  const quiet = { sleep: async () => {}, log: () => {}, attestations: 3, lookups: 2 };
  const lost = { lost: true, reason: "not found" };

  it("waits for the search before it attests again", async () => {
    let made = 0;
    const answers = [lost, null];
    const index = await attestUntilFound({
      ...quiet,
      attest: () => bundle(String(++made)),
      look: async () => answers.shift(),
    });
    expect([index, made]).toEqual(["1", 1]);
  });

  it("attests again when the search never finds the entry, and answers with the one it finds", async () => {
    let made = 0;
    const index = await attestUntilFound({
      ...quiet,
      attest: () => bundle(String(++made)),
      look: async (b) => (entryOf(b).logIndex === "2" ? null : lost),
    });
    expect([index, made]).toEqual(["2", 2]);
  });

  it("fails after the last attestation, and makes no second entry when the log does not answer", async () => {
    for (const [miss, entries] of [
      [lost, 3],
      [{ lost: false, reason: "the log answered HTTP 500" }, 1],
    ]) {
      let made = 0;
      const run = attestUntilFound({
        ...quiet,
        attest: () => bundle(String(++made)),
        look: async () => miss,
      });
      await expect(run).rejects.toThrow(miss.reason);
      expect(made).toBe(entries);
    }
  });

  it("takes a version's own section from a CHANGELOG", () => {
    const text = "# x\n\n## 1.2.0\n\n### Minor\n\n- b\n\n## 1.1.0\n\n- a\n";
    expect(changelogSection(text, "1.2.0")).toBe("### Minor\n\n- b");
    expect(changelogSection(text, "1.1.0")).toBe("- a");
    expect(changelogSection(text, "1.1")).toBe("");
  });
});

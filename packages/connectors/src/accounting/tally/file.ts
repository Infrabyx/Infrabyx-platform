// A file of vouchers for TallyPrime (owner answer #396; R1-D-764). For books that no agent reaches: a
// person imports it by hand (Alt+O, Transactions). It writes a file and posts nothing, touches no
// database and keeps nothing.
//
// The vouchers are the agent's own (`@infrabyx/contracts/tally-voucher`), with the same REMOTEID. So the
// same journal, sent once by the agent and once in a file, or loaded twice from a file, is one voucher to
// TallyPrime and not a new one, as Tally describes its import ("Import Data – FAQ"). That is still to be
// tried with a real company [VERIFY, OWNER-QUESTIONS #128].
import { sha256Hex } from "@infrabyx/crypto";
import { PortError } from "@infrabyx/contracts/errors";
import { assertBalancedBatch, type JournalBatch } from "@infrabyx/contracts/ports";
import { remoteIdOf, tallyImportXml, tallyVoucherXml } from "@infrabyx/contracts/tally-voucher";
import { ADAPTER, PORT } from "./shared.js";

export const TALLY_FILE_MAX_VOUCHERS = 10_000;
export const TALLY_FILE_MAX_BYTES = 32 * 1024 * 1024;

export interface TallyFile {
  /** The XML, in plain ASCII: any other character is written as its number. */
  body: Uint8Array;
  sha256: string;
  /** What stands in it, for the person who imports it and for the record. */
  vouchers: number;
  /** The sum of all debits, which is the sum of all credits. */
  totalPaise: number;
  /** The first and the last voucher date. */
  from: string;
  to: string;
  /** The names that the company in TallyPrime must know already; the file creates none. */
  ledgers: string[];
  costCentres: string[];
  voucherTypes: string[];
}

const refused = (detail: string) => new PortError("IPB-UX-004", PORT, { adapter: ADAPTER, detail });
const sorted = (s: Set<string>) => [...s].sort();

/**
 * Write journal batches into one file for `company` (its name in TallyPrime, letter for letter). The
 * same batches give the same bytes. Every batch is checked as before a posting: a voucher whose debits
 * and credits differ, an agent as the sender or one journal twice is refused, and no file comes out.
 */
export function tallyFile(o: { company: string; batches: readonly unknown[] }): TallyFile {
  // eslint-disable-next-line no-control-regex
  if (!/^[^\u0000-\u001f\u007f]{1,120}$/.test(o.company) || o.company.trim() !== o.company)
    throw refused("the company is its name in TallyPrime, up to 120 characters");
  const batches: JournalBatch[] = o.batches.map((b) => assertBalancedBatch(PORT, b));
  const count = batches.reduce((n, b) => n + b.entries.length, 0);
  if (count === 0) throw refused("there is no voucher to write");
  if (count > TALLY_FILE_MAX_VOUCHERS)
    throw refused(`a file holds at most ${TALLY_FILE_MAX_VOUCHERS} vouchers; there are ${count}`);
  if (new Set(batches.map((b) => b.journalId)).size !== batches.length)
    throw refused("a journal is in the file twice");
  const ledgers = new Set<string>();
  const costCentres = new Set<string>();
  const voucherTypes = new Set<string>();
  const dates: string[] = [];
  const ids = new Set<string>();
  let totalPaise = 0;
  const vouchers = batches.flatMap((b) =>
    b.entries.map((e) => {
      voucherTypes.add(e.voucherType);
      dates.push(e.date);
      for (const l of e.lines) {
        ledgers.add(l.ledger);
        if (l.costCentre) costCentres.add(l.costCentre);
        if (l.side === "debit") totalPaise += l.amountPaise;
      }
      // Two journals can come to one id, as both parts may hold a colon: Tally would keep one of them.
      const id = remoteIdOf(b.journalId, e.reference);
      if (ids.has(id)) throw refused("two vouchers have the same id");
      ids.add(id);
      return tallyVoucherXml(id, e);
    }),
  );
  if (!Number.isSafeInteger(totalPaise)) throw refused("the file's total is too large");
  const text = tallyImportXml(o.company, vouchers);
  // XML has no way to write these, not even as a number: half a character, U+FFFE and U+FFFF.
  if (/[\p{Cs}\ufffe\uffff]/u.test(text))
    throw refused("a name or a narration has a sign that XML cannot carry");
  // Names are the only place for other characters, so a number stands for each of them everywhere.
  const xml = text.replace(/[^\u0020-\u007e]/gu, (c) => `&#${c.codePointAt(0)!};`);
  const body = new TextEncoder().encode(xml);
  if (body.byteLength > TALLY_FILE_MAX_BYTES)
    throw refused(`the file is larger than ${TALLY_FILE_MAX_BYTES / 1024 / 1024} MiB`);
  dates.sort();
  return {
    body,
    sha256: sha256Hex(body),
    vouchers: count,
    totalPaise,
    from: dates[0]!,
    to: dates.at(-1)!,
    ledgers: sorted(ledgers),
    costCentres: sorted(costCentres),
    voucherTypes: sorted(voucherTypes),
  };
}

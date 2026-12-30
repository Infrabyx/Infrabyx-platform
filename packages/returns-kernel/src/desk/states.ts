// The State code of a raw file's words (UCRF Commercial, section 8.5): by its name, by what the word has
// meant in the last file, by a near spelling, or by the PIN code; the last two are asked, never sure.

const NAMES: Readonly<Record<string, string>> = {
  "ANDAMAN AND NICOBAR ISLANDS": "01",
  "ANDHRA PRADESH": "02",
  "ARUNACHAL PRADESH": "03",
  ASSAM: "04",
  BIHAR: "05",
  CHANDIGARH: "06",
  CHHATTISGARH: "07",
  "DADRA AND NAGAR HAVELI AND DAMAN AND DIU": "08",
  "DADRA AND NAGAR HAVELI": "08",
  "DAMAN AND DIU": "08",
  GOA: "10",
  GUJARAT: "11",
  HARYANA: "12",
  "HIMACHAL PRADESH": "13",
  "JAMMU AND KASHMIR": "14",
  JHARKHAND: "15",
  KARNATAKA: "16",
  KERALA: "17",
  LAKSHADWEEP: "18",
  "MADHYA PRADESH": "19",
  MAHARASHTRA: "20",
  MANIPUR: "21",
  MEGHALAYA: "22",
  MIZORAM: "23",
  NAGALAND: "24",
  "NEW DELHI": "25",
  DELHI: "25",
  ORISSA: "26",
  ODISHA: "26",
  PUDUCHERRY: "27",
  PONDICHERRY: "27",
  PUNJAB: "28",
  RAJASTHAN: "29",
  SIKKIM: "30",
  "TAMIL NADU": "31",
  TRIPURA: "32",
  "UTTAR PRADESH": "33",
  UTTARAKHAND: "34",
  UTTARANCHAL: "34",
  "WEST BENGAL": "35",
  TELANGANA: "36",
  LADAKH: "37",
};
/**
 * The State most PIN codes with these two digits are of: 40 is also Goa's and 73 also Sikkim's, among
 * others. So a State read from a PIN is never sure, and a person looks at it.
 */
const PIN_STATE: Readonly<Record<string, string>> = {
  "11": "25",
  "12": "12",
  "13": "12",
  "14": "28",
  "15": "28",
  "17": "13",
  "30": "29",
  "31": "29",
  "32": "29",
  "33": "29",
  "34": "29",
  "36": "11",
  "37": "11",
  "38": "11",
  "39": "11",
  "40": "20",
  "41": "20",
  "42": "20",
  "43": "20",
  "44": "20",
  "45": "19",
  "46": "19",
  "47": "19",
  "48": "19",
  "49": "07",
  "50": "36",
  "56": "16",
  "57": "16",
  "58": "16",
  "59": "16",
  "60": "31",
  "61": "31",
  "62": "31",
  "63": "31",
  "64": "31",
  "67": "17",
  "68": "17",
  "69": "17",
  "70": "35",
  "71": "35",
  "72": "35",
  "73": "35",
  "74": "35",
  "75": "26",
  "76": "26",
  "77": "26",
  "78": "04",
};

/** How alike two names are (Ratcliff and Obershelp), as Python's `difflib` measures it. */
function likeness(a: string, b: string): number {
  const same = (a0: number, a1: number, b0: number, b1: number): number => {
    let best = { i: a0, j: b0, n: 0 };
    let runs = new Map<number, number>();
    for (let i = a0; i < a1; i++) {
      const next = new Map<number, number>();
      for (let j = b0; j < b1; j++) {
        if (a[i] !== b[j]) continue;
        const n = (runs.get(j - 1) ?? 0) + 1;
        next.set(j, n);
        if (n > best.n) best = { i: i - n + 1, j: j - n + 1, n };
      }
      runs = next;
    }
    return best.n
      ? best.n + same(a0, best.i, b0, best.j) + same(best.i + best.n, a1, best.j + best.n, b1)
      : 0;
  };
  const total = a.length + b.length;
  return total ? (2 * same(0, a.length, 0, b.length)) / total : 1;
}

/** The code of a State's name in capitals; `sure` is false where a person must look at it. */
export function stateOf(
  name: string,
  pin: string,
  learned: ReadonlyMap<string, string>,
): { code: string; sure: boolean } {
  const known = (Object.hasOwn(NAMES, name) ? NAMES[name] : undefined) ?? learned.get(name);
  if (known) return { code: known, sure: true };
  // a cell longer than any name is not a misspelt one
  const near =
    name.length > 80
      ? undefined
      : Object.keys(NAMES)
          .map((s) => ({ s, like: likeness(s, name) }))
          .filter((x) => x.like >= 0.85)
          .sort((a, b) => b.like - a.like || (a.s < b.s ? 1 : -1))[0];
  return { code: near ? (NAMES[near.s] ?? "") : (PIN_STATE[pin.slice(0, 2)] ?? ""), sure: false };
}

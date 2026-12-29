// @infrabyx/contracts/amount-words — an amount in the words of an Indian paper (owner answer #396;
// R1-D-763): lakh and crore, "Rupees … and … Paise Only". Whole numbers only, never floating point, and
// one form for every paper, so that figures and words never differ between two products.

const ONES =
  "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen".split(
    " ",
  );
const TENS = "Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split(" ");

const below100 = (n: number): string =>
  n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10) - 2]!}${n % 10 ? `-${ONES[n % 10]!}` : ""}`;

function words(n: number): string {
  if (n < 100) return below100(n);
  const out: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  if (crore) out.push(`${words(crore)} Crore`);
  for (const [size, base, name] of [
    [100_000, 100, "Lakh"],
    [1_000, 100, "Thousand"],
    [100, 10, "Hundred"],
  ] as const) {
    const part = Math.floor(n / size) % base;
    if (part) out.push(`${below100(part)} ${name}`);
  }
  if (n % 100) out.push(below100(n % 100));
  return out.join(" ");
}

/** `1250000` → `"Twelve Lakh Fifty Thousand"`; below zero, `"Minus …"`. */
export function numberInWords(n: number): string {
  if (!Number.isSafeInteger(n)) throw new RangeError("only a whole number has words");
  return `${n < 0 ? "Minus " : ""}${words(Math.abs(n))}`;
}

/**
 * Paise in the words of a cheque or an invoice: `12345678` → `"Rupees One Lakh Twenty-Three Thousand Four
 * Hundred Fifty-Six and Seventy-Eight Paise Only"`. Below one rupee: `"Fifty Paise Only"`; nothing:
 * `"Rupees Zero Only"`.
 */
export function amountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError("an amount is a whole number of paise");
  const all = Math.abs(paise);
  const p = all % 100;
  const rupees = (all - p) / 100;
  const parts = [
    ...(rupees || !p ? [`Rupees ${words(rupees)}`] : []),
    ...(p ? [`${words(p)} ${p === 1 ? "Paisa" : "Paise"}`] : []),
  ];
  return `${paise < 0 ? "Minus " : ""}${parts.join(" and ")} Only`;
}

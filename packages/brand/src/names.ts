// The name a tenant gives its portal (Equator PR-EQ-034; R1-D-588): plain text that must not read as
// a court, a regulator or a government body. The platform's own words always apply; a product adds
// its own. A word matches whole ("Courtyard" is allowed), whatever its case, accents, width, dots or
// spacing, and letters of look-alike alphabets are refused. This is a filter, not a judgement: the
// tenant's second person still approves every name.
export const PORTAL_NAME_MAX = 60;

/** Words and phrases no portal name may hold, in English and Hindi. */
export const PORTAL_NAME_BANNED: readonly string[] = Object.freeze([
  "court",
  "courts",
  "adalat",
  "lok adalat",
  "nyayalaya",
  "tribunal",
  "tribunals",
  "judge",
  "judiciary",
  "judicial",
  "magistrate",
  "government",
  "govt",
  "sarkar",
  "sarkari",
  "ministry",
  "mantralaya",
  "parliament",
  "commissioner",
  "ombudsman",
  "lokpal",
  "regulator",
  "regulatory authority",
  "statutory authority",
  "police",
  "nalsa",
  "niti aayog",
  "rbi",
  "reserve bank",
  "sebi",
  "irdai",
  "trai",
  "nclt",
  "nclat",
  "uidai",
  "न्यायालय",
  "अदालत",
  "लोक अदालत",
  "न्यायाधिकरण",
  "न्यायाधीश",
  "सरकार",
  "सरकारी",
  "मंत्रालय",
  "आयोग",
  "लोकपाल",
  "पुलिस",
  "भारतीय रिज़र्व बैंक",
  "रिज़र्व बैंक",
]);

// Latin, the scripts of the Eighth Schedule's languages, digits, spaces and marks. Cyrillic, Greek
// and others are left out because their letters pass for Latin ones.
const OTHER_SCRIPT =
  /[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Arabic}\p{Script=Ol_Chiki}\p{Script=Meetei_Mayek}\p{Script=Common}\p{Script=Inherited}]/u;
// Joiners are part of Indic spelling; the other invisible characters only hide letters.
const INVISIBLE =
  /\u034F|\u17B4|\u17B5|[\u00AD\u115F\u1160\u180E\u200B\u2060-\u2065\u2800\u3164\uFEFF\uFFA0]|\p{Variation_Selector}|[\u{E0000}-\u{E0FFF}]/u;

/** Compared form: compatibility letters, lower case, Latin accents and joiners off, one space. */
function words(s: string): string[] {
  const plain = s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/(?<=\p{Script=Latin}\p{M}*)\p{M}/gu, "")
    .replace(/[\u200C\u200D]/g, "")
    // The dot below that Hindi writes on borrowed sounds is often left out.
    .replace(/\u093C/g, "")
    .replace(/['’.]/g, "");
  const out: string[] = [];
  const spaced = new Set<number>();
  for (const w of plain.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)) {
    const last = out.at(-1);
    // Letters set apart ("c o u r t") read as one word.
    if ([...w].length === 1 && last !== undefined && spaced.has(out.length - 1))
      out[out.length - 1] = last + w;
    else {
      out.push(w);
      if ([...w].length === 1) spaced.add(out.length - 1);
    }
  }
  return out;
}

/** Why a portal name is refused, or null. `banned` holds the product's own words. */
export function portalNameProblem(name: string, banned: readonly string[] = []): string | null {
  if (INVISIBLE.test(name)) return "invisible characters are not allowed";
  if (OTHER_SCRIPT.test(name)) return "write the name in Latin letters or an Indian script";
  if (!/\p{L}/u.test(name)) return "the name needs at least one letter";
  const have = ` ${words(name).join(" ")} `;
  for (const b of [...PORTAL_NAME_BANNED, ...banned]) {
    const w = words(b).join(" ");
    if (w && have.includes(` ${w} `))
      return `"${b}" reads as a court, a regulator or a government body, or is reserved`;
  }
  return null;
}

// The words of the repeatable rows and of the fingerprint field (Finbyx PR-FBX-943, PR-FBX-944;
// R1-D-752). In their own module, so that they are not in the base catalogue every client view
// carries. A product's catalogue wins, as elsewhere: it may set any of these keys.
import type { Messages } from "./messages.js";
import { ownWords, type Words } from "./own-words.js";

const EN = {
  "ui.rows.add": "Add {item}",
  "ui.rows.remove": "Remove {item} {n}",
  "ui.rows.title": "{item} {n}",
  "ui.rows.added": "{item} {n} added.",
  "ui.rows.removed": "{item} {n} removed. {count} left.",
  "ui.rows.full": "You can enter at most {max}.",
  "ui.fingerprint.how":
    "Choose the file. It stays on your device: only its fingerprint is sent, never the file.",
  "ui.fingerprint.value": "Fingerprint (SHA-256)",
  "ui.fingerprint.value_hint":
    "Filled in when you choose the file. 64 characters, 0 to 9 and a to f.",
  "ui.fingerprint.working": "Reading {name}",
  "ui.fingerprint.done": "Fingerprint of {name} filled in.",
  "ui.fingerprint.missing": "Choose the file, or enter its fingerprint",
  "ui.fingerprint.wrong": "Enter the 64 characters of the fingerprint, 0 to 9 and a to f",
  "ui.fingerprint.empty": "{name} is empty. Choose another file.",
  "ui.fingerprint.too_large": "{name} is larger than {limit} MB. Choose a smaller file.",
  "ui.fingerprint.unreadable": "{name} could not be read. Choose it again.",
  "ui.fingerprint.unavailable":
    "This browser cannot make the fingerprint here. Enter it in the field below.",
} as const;

export type FormWord = keyof typeof EN;

const HI: Readonly<Record<FormWord, string>> = {
  "ui.rows.add": "{item} जोड़ें",
  "ui.rows.remove": "{item} {n} हटाएँ",
  "ui.rows.title": "{item} {n}",
  "ui.rows.added": "{item} {n} जोड़ा गया।",
  "ui.rows.removed": "{item} {n} हटाया गया। {count} शेष।",
  "ui.rows.full": "आप अधिकतम {max} दर्ज कर सकते हैं।",
  "ui.fingerprint.how":
    "फ़ाइल चुनें। वह आपके डिवाइस पर ही रहती है: केवल उसका फ़िंगरप्रिंट भेजा जाता है, फ़ाइल कभी नहीं।",
  "ui.fingerprint.value": "फ़िंगरप्रिंट (SHA-256)",
  "ui.fingerprint.value_hint": "फ़ाइल चुनने पर अपने आप भरता है। 64 अक्षर, 0 से 9 और a से f।",
  "ui.fingerprint.working": "{name} पढ़ी जा रही है",
  "ui.fingerprint.done": "{name} का फ़िंगरप्रिंट भर दिया गया।",
  "ui.fingerprint.missing": "फ़ाइल चुनें या उसका फ़िंगरप्रिंट दर्ज करें",
  "ui.fingerprint.wrong": "फ़िंगरप्रिंट के 64 अक्षर दर्ज करें, 0 से 9 और a से f",
  "ui.fingerprint.empty": "{name} खाली है। दूसरी फ़ाइल चुनें।",
  "ui.fingerprint.too_large": "{name} {limit} MB से बड़ी है। छोटी फ़ाइल चुनें।",
  "ui.fingerprint.unreadable": "{name} पढ़ी नहीं जा सकी। उसे फिर से चुनें।",
  "ui.fingerprint.unavailable":
    "यह ब्राउज़र यहाँ फ़िंगरप्रिंट नहीं बना सकता। उसे नीचे के फ़ील्ड में दर्ज करें।",
};

/** Hindi drafts awaiting the owner's translation review (R1-D-490 (b)). */
export const FORM_DRAFT_WORDS: readonly string[] = Object.keys(HI);

export const formWords = (t: Messages): Words<FormWord> => ownWords(t, EN, HI);

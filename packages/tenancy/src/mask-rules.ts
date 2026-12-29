// The rules of `mask.rules.json` as a module (PR-LD-72; R1-D-768). A bundler carries a module along; a
// JSON file that is read by its path stays behind, and a page then fails in the image. A test keeps
// the two the same: change the JSON file first, then this one.
import type { MaskRule } from "./mask.js";

export const MASK_RULES_FILE: { version: number; rules: Record<string, MaskRule> } = {
  version: 1,
  rules: {
    aadhaar: {
      strategy: "last",
      keep: 4,
      template: "XXXX XXXX {last}",
      reveal: "never",
    },
    pan: {
      strategy: "pan",
      reveal: "ledgered",
    },
    bank_account: {
      strategy: "last",
      keep: 4,
      template: "XXXX{last}",
      reveal: "ledgered",
    },
    card_pan: {
      strategy: "last",
      keep: 4,
      template: "XXXX XXXX XXXX {last}",
      reveal: "never",
    },
    mobile: {
      strategy: "mobile",
      keep: 3,
      reveal: "ledgered",
    },
    email: {
      strategy: "email",
      reveal: "ledgered",
    },
    passport: {
      strategy: "last",
      keep: 3,
      reveal: "ledgered",
    },
  },
};

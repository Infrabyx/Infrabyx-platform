// Words about an incident, for people outside: no control characters, no Aadhaar number, no PAN.
import { z } from "zod";
import { grcPersonalDataProblems } from "./events/grc-events.js";

// eslint-disable-next-line no-control-regex -- refuses control characters, except a tab and line ends
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const words = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .superRefine((v, ctx) => {
      if (CONTROL.test(v)) ctx.addIssue({ code: "custom", message: "a control character" });
      for (const message of grcPersonalDataProblems(v)) ctx.addIssue({ code: "custom", message });
    });

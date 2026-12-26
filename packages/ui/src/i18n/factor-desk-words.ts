// The words of the two screens on which the platform's people help somebody who lost every second
// factor (R1-D-661). The provider's own console, so in English, as the incident screens' operator part.
import type { Messages } from "./messages.js";
import { ownWords, type Words } from "./own-words.js";

const EN = {
  "ui.factor_desk.title": "Requests to reset second factors",
  "ui.factor_desk.description":
    "People who are alone in their organisation and lost every passkey, app and recovery code.",
  "ui.factor_desk.none": "No open requests",
  "ui.factor_desk.none_why": "A request appears here when the person asks for it after signing in.",
  "ui.factor_desk.col.account": "Account",
  "ui.factor_desk.col.asked": "Asked",
  "ui.factor_desk.col.until": "Open until",
  "ui.factor_desk.col.state": "State",
  "ui.factor_desk.state.check": "Identity check needed",
  "ui.factor_desk.state.confirm": "Waits for the second person",
  "ui.factor_desk.state.wait": "Waiting time runs",
  "ui.factor_desk.state.ready": "The person can finish it",
  "ui.factor_desk.state.colleague": "Confirmed by a colleague",
  "ui.factor_desk.request": "Reset for {account}",
  "ui.factor_desk.fact.checked": "Identity checked",
  "ui.factor_desk.fact.checked_by": "Checked by",
  "ui.factor_desk.fact.method": "How",
  "ui.factor_desk.fact.reference": "Filed under",
  "ui.factor_desk.fact.confirmed": "Confirmed",
  "ui.factor_desk.fact.opens": "Can be finished from",
  "ui.factor_desk.method.in_person": "In person, with an identity document",
  "ui.factor_desk.method.video_call": "On a video call, with an identity document",
  "ui.factor_desk.method.registered_address":
    "By a letter to the registered address and its answer",
  "ui.factor_desk.check.title": "Record the identity check",
  "ui.factor_desk.check.why":
    "Check who is asking before you record it. A call or a message to the login alone is not a check.",
  "ui.factor_desk.check.code": "Code on the person's screen",
  "ui.factor_desk.check.code_hint":
    "Ask the person to read the eight letters to you during the check. Never read them out yourself. If they do not match, stop this request.",
  "ui.factor_desk.check.choose": "Choose one",
  "ui.factor_desk.check.reference": "Where the check is filed",
  "ui.factor_desk.check.reference_hint":
    "A case number. Do not enter a document number or anything you saw.",
  "ui.factor_desk.check.submit": "Record the check",
  "ui.factor_desk.confirm.title": "Confirm the reset",
  "ui.factor_desk.confirm.why":
    "The person is told at every address, and can remove the lost factors after 72 hours.",
  "ui.factor_desk.confirm.own": "You made the check. Another person has to confirm it.",
  "ui.factor_desk.confirm.submit": "Confirm",
  "ui.factor_desk.notice.title": "The person was not told at every address",
  "ui.factor_desk.notice.why": "Send the notice again. If it still fails, stop the request.",
  "ui.factor_desk.notice.submit": "Send again",
  "ui.factor_desk.stop.title": "Stop the request",
  "ui.factor_desk.stop.why": "Stop it when anything is in doubt. The account stays as it is.",
  "ui.factor_desk.stop.submit": "Stop the request",
};

export type FactorDeskWord = keyof typeof EN;
export const factorDeskWords = (t: Messages): Words<FactorDeskWord> => ownWords(t, EN);

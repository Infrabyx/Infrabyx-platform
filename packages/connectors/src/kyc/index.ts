// KYC adapters (owner answers #87 and #91, R1-D-22, R1-D-33): `digio-kyc`, the reference for
// DigiLocker and Aadhaar offline, and `idfy-kyc`, the alternative for PAN, face match and
// liveness. Both are off behind `int.kyc.<vendor>.enabled` and `unproven` until the owner's
// accounts exist. `kycMethodRouter` routes each method to the first adapter that provides it
// (Digio first, IDfy second; Finbyx PR-FBX-24). Keyed DigiLocker pulls are kept in a
// `DigilockerPullStore` (`PgDigilockerPullStore` on `connectors.kyc_digilocker_pull`; PR-UDF-040).
// Aadhaar OTP e-KYC is off unless an adapter is built with `notifiedEntity: true`; keyed verifies
// are kept in an `AadhaarOtpVerifyStore` (`PgAadhaarOtpVerifyStore`, `connectors.kyc_aadhaar_otp_verify`;
// PR-UDF-041). Bank account checks are pennyless only, by mode, and keyed checks are kept in a
// `BankAccountVerifyStore` (`PgBankAccountVerifyStore`, `connectors.kyc_bank_account_verify`;
// PR-UDF-043). Liveness checks are by mode (IDfy: passive), every score carries the threshold
// applied, and keyed liveness and face-match checks are kept in a `KycScoreCheckStore`
// (`PgKycScoreCheckStore`, `connectors.kyc_score_check`; PR-UDF-044). An LSP's signed V-CIP
// hand-off lands on `VcipConductor.launchVcip` (the RE side; Digio and IDfy refuse it; PR-UDF-045).
// A provider's V-CIP webhook is verified without a vendor call by `standardWebhookKycVerifier`
// (Standard Webhooks; Digio and IDfy refuse `verifyWebhook` until their schemes are known; PR-UDF-046).
// `cashfree-kyc` is a second source for PAN, face match and photo liveness (R1-D-758), off as well.
// `digio-ckyc` searches and downloads at the CKYC registry under its version 2.0 (R1-D-776), off.
// `AmlRescreen` screens a tenant's customers again when they are due (PR-EQ-024); no adapter here
// provides `amlScreen` yet.
export * from "./aadhaar-otp.js";
export * from "./bank-account.js";
export * from "./cashfree.js";
export * from "./digio.js";
export * from "./digio-ckyc.js";
export * from "./digilocker-pulls.js";
export * from "./idfy.js";
export * from "./rescreen.js";
export * from "./routing.js";
export * from "./score-checks.js";
export * from "./vcip.js";
export * from "./webhook.js";

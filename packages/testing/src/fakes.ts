// Fakes for the ports PL1 consumes (PL1 plan §10): SECRETS, KMS, STORAGE, FEATURE_FLAG, IDENTITY.
export {
  fakeKms,
  MemorySecrets,
  MemoryStorage,
  MemoryIdentity,
  MemoryPushTokenStore,
  MemoryEsignEnvelopeStore,
  type MemoryStorageKeyRefs,
  type MemoryStorageOptions,
  // PAYMENTS (PR-UDF-120).
  FAKE_CHECKOUT_HOST,
  FakePayments,
  // The certificate number of the lender fake (PR-UDF-149).
  fakeCertificateNo,
  // Messages kept in memory (PR-EQ-014), WhatsApp and push too, with the receipt of a provider (PR-EQ-1009).
  RecordingEmail,
  RecordingPush,
  RecordingSms,
  RecordingWhatsapp,
  type RecordedPush,
  type RecordedReceipt,
  type RecordedWhatsapp,
} from "@infrabyx/fakes";

export { MemoryFlagProvider, MemorySnapshotStore } from "@infrabyx/config/flags";

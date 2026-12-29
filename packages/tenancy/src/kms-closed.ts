import { PortError } from "@infrabyx/contracts/errors";
import type { KmsPort } from "@infrabyx/contracts/ports";

/** The KMS as an envelope uses it, with every failure as the refusal IPB-KMS-001. */
export function failClosed(
  kms: KmsPort,
  o: {
    reason: string;
    detail: string;
    /** Give a refusal that the adapter already made this reason too. */
    always?: boolean;
  },
): KmsPort {
  const closed = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (e) {
      if (!o.always && e instanceof PortError && e.code === "IPB-KMS-001") throw e;
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: kms.descriptor.adapter,
        detail: o.detail,
        meta: { reason: o.reason },
      });
    }
  };
  return Object.create(kms, {
    generateDataKey: {
      value: (keyId: string, aad?: Uint8Array) => closed(() => kms.generateDataKey(keyId, aad)),
    },
    decrypt: {
      value: (keyId: string, ciphertext: Uint8Array, aad?: Uint8Array) =>
        closed(() => kms.decrypt(keyId, ciphertext, aad)),
    },
  }) as KmsPort;
}

// A product's own digest-pinned image for a named service (FinbyxCl PR-FBX-76; R1-D-384).
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEST_IMAGES, isPinnedImage, serviceImage } from "./containers.js";

const DEBIAN =
  "clamav/clamav-debian:1.5.5@sha256:5d5e5c417136d53eb326985c8cb7b39427e8cd70f1d8d1ab039622d80322e7cf";

describe("isPinnedImage", () => {
  it("holds for every pinned test image", () => {
    for (const [name, img] of Object.entries(TEST_IMAGES))
      expect(isPinnedImage(img.image), name).toBe(true);
  });

  it("accepts a digest with or without a tag, and a registry host with a port", () => {
    expect(isPinnedImage(DEBIAN)).toBe(true);
    expect(isPinnedImage(`clamav/clamav-debian@sha256:${"a".repeat(64)}`)).toBe(true);
    expect(isPinnedImage(`mirror.gcr.io/clamav/clamav-debian:1.5.5@sha256:${"0".repeat(64)}`)).toBe(
      true,
    );
    expect(isPinnedImage(`localhost:5000/av/clamd:1@sha256:${"f".repeat(64)}`)).toBe(true);
  });

  it("refuses a tag alone, a short or upper-case digest, another algorithm and stray text", () => {
    for (const bad of [
      "clamav/clamav-debian:1.5.5",
      "clamav/clamav-debian:latest",
      `clamav/clamav-debian@sha256:${"a".repeat(63)}`,
      `clamav/clamav-debian@sha256:${"A".repeat(64)}`,
      `clamav/clamav-debian@sha512:${"a".repeat(128)}`,
      ` ${DEBIAN}`,
      `${DEBIAN}\n`,
      `${DEBIAN} --privileged`,
      `Clamav/clamav-debian@sha256:${"a".repeat(64)}`,
      "",
    ])
      expect(isPinnedImage(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("serviceImage", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is the pinned test image when nothing overrides it", async () => {
    expect(await serviceImage("clamav")).toBe(TEST_IMAGES.clamav.image);
  });

  it("takes the image option, then IPB_TEST_<NAME>_IMAGE", async () => {
    const other = `clamav/clamav-debian@sha256:${"b".repeat(64)}`;
    vi.stubEnv("IPB_TEST_CLAMAV_IMAGE", other);
    expect(await serviceImage("clamav")).toBe(other);
    expect(await serviceImage("clamav", { image: DEBIAN })).toBe(DEBIAN);
    // Another service's variable does not apply.
    expect(await serviceImage("postgres")).toBe(TEST_IMAGES.postgres.image);
  });

  it("refuses an override that is not pinned by digest", async () => {
    await expect(serviceImage("clamav", { image: "clamav/clamav-debian:1.5.5" })).rejects.toThrow(
      /the image option must be pinned by digest/,
    );
    vi.stubEnv("IPB_TEST_CLAMAV_IMAGE", "clamav/clamav-debian:latest");
    await expect(serviceImage("clamav")).rejects.toThrow(
      /IPB_TEST_CLAMAV_IMAGE must be pinned by digest/,
    );
  });

  it("refuses an override together with build", async () => {
    await expect(
      serviceImage("keycloak", { image: DEBIAN, build: { context: "." } }),
    ).rejects.toThrow(/cannot be combined with build/);
  });
});

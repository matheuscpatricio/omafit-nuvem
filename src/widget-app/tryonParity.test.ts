import { describe, expect, it } from "vitest";
import {
  TRYON_CLIENT_IMAGE_MAX_DIMENSION,
  TRYON_CLIENT_IMAGE_QUALITY,
  computeBlobSha256,
  computeResizedDimensions,
  getOptimizedRemoteTryOnImageUrl,
} from "./tryonParity";

describe("tryonParity client compression and deduplication helpers", () => {
  it("downscales large shopper photos to <= 1024px while keeping aspect ratio", () => {
    expect(TRYON_CLIENT_IMAGE_MAX_DIMENSION).toBe(1024);
    expect(TRYON_CLIENT_IMAGE_QUALITY).toBeLessThanOrEqual(0.8);

    const portrait = computeResizedDimensions(3024, 4032);
    expect(portrait.height).toBe(1024);
    expect(portrait.width).toBe(768);

    const small = computeResizedDimensions(640, 800);
    expect(small).toEqual({ width: 640, height: 800 });
  });

  it("applies 1024px/78 quality query hints on remote garment images", () => {
    const out = getOptimizedRemoteTryOnImageUrl("https://cdn.nuvemshop.com/store/dress.jpg");
    expect(out).toContain("width=1024");
    expect(out).toContain("quality=78");
  });

  it("computes deterministic sha256 hex for identical photo blobs", async () => {
    const a = new Blob(["nuvem-shopper-photo"], { type: "image/webp" });
    const b = new Blob(["nuvem-shopper-photo"], { type: "image/webp" });
    const c = new Blob(["nuvem-shopper-photo-2"], { type: "image/webp" });

    const hashA = await computeBlobSha256(a);
    const hashB = await computeBlobSha256(b);
    const hashC = await computeBlobSha256(c);

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasTransparency } from "./thumbnailLoaders";

/** jsdom draws nothing, so the canvas hands back the pixels the test gives it. */
function withPixels(alphas: number[]) {
  const data = new Uint8ClampedArray(alphas.length * 4);
  alphas.forEach((alpha, index) => { data[index * 4 + 3] = alpha; });
  const context = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  return context;
}

afterEach(() => vi.restoreAllMocks());

describe("hasTransparency", () => {
  const image = document.createElement("img");

  it("is false when every pixel is fully opaque", () => {
    withPixels([255, 255, 255, 255]);
    expect(hasTransparency(image, 800, 600)).toBe(false);
  });

  it("is true when one pixel is see-through, even partly", () => {
    withPixels([255, 255, 254, 255]);
    expect(hasTransparency(image, 800, 600)).toBe(true);
    withPixels([0, 255, 255, 255]);
    expect(hasTransparency(image, 800, 600)).toBe(true);
  });

  it("reads only the picture, not the empty frame around a fitted one", () => {
    const context = withPixels([255]);
    hasTransparency(image, 100, 400);
    // A tall picture fitted into the 400 x 300 frame is 75 wide, centred.
    expect(context.getImageData).toHaveBeenCalledWith(163, 0, 75, 300);
  });
});

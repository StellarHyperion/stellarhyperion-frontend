import { describe, expect, it } from "vitest";
import {
  SKY_FRAME_PIXEL_BUDGET,
  SKY_MAX_PIXEL_RATIO,
  skyFrameBufferSize,
} from "../src/components/sky/sky-frame";

/**
 * Representative high-DPI fixtures. The decorative canvas must keep its backing store inside
 * the pixel budget at every one of them, and it must never allocate more pixels when the device
 * pixel ratio rises past the cap.
 */
const fixtures = [
  { label: "320x640 at 1x", width: 320, height: 640, dpr: 1 },
  { label: "320x640 at 2x", width: 320, height: 640, dpr: 2 },
  { label: "320x640 at 3x", width: 320, height: 640, dpr: 3 },
  { label: "320x640 at 4x", width: 320, height: 640, dpr: 4 },
  { label: "390x844 at 2x", width: 390, height: 844, dpr: 2 },
  { label: "390x844 at 3x", width: 390, height: 844, dpr: 3 },
  { label: "768x1024 at 2x", width: 768, height: 1024, dpr: 2 },
  { label: "1280x1000 at 1x", width: 1280, height: 1000, dpr: 1 },
  { label: "1280x1000 at 2x", width: 1280, height: 1000, dpr: 2 },
  { label: "1280x1000 at 4x", width: 1280, height: 1000, dpr: 4 },
  { label: "1440x900 at 2x", width: 1440, height: 900, dpr: 2 },
  { label: "1920x1080 at 3x", width: 1920, height: 1080, dpr: 3 },
  { label: "2560x1440 at 2x", width: 2560, height: 1440, dpr: 2 },
  { label: "3840x2160 at 2x", width: 3840, height: 2160, dpr: 2 },
  { label: "8000x6000 at 3x", width: 8000, height: 6000, dpr: 3 },
];

function expectedRatio(width: number, height: number, dpr: number): number {
  return Math.min(SKY_MAX_PIXEL_RATIO, dpr, Math.sqrt(SKY_FRAME_PIXEL_BUDGET / (width * height)));
}

describe("Sky frame buffer sizing at high device pixel ratios", () => {
  for (const fixture of fixtures) {
    it(`keeps ${fixture.label} inside the pixel budget`, () => {
      const frame = skyFrameBufferSize(fixture.width, fixture.height, fixture.dpr);
      const ratio = expectedRatio(fixture.width, fixture.height, fixture.dpr);
      expect(frame.ratio).toBeCloseTo(ratio, 10);
      expect(frame.width).toBe(Math.max(1, Math.floor(fixture.width * ratio)));
      expect(frame.height).toBe(Math.max(1, Math.floor(fixture.height * ratio)));
      expect(frame.width * frame.height).toBeLessThanOrEqual(SKY_FRAME_PIXEL_BUDGET);
    });
  }

  it("caps the ratio at 1.5 even when the device reports more", () => {
    const small = skyFrameBufferSize(320, 640, 2);
    const extreme = skyFrameBufferSize(320, 640, 8);
    expect(small.ratio).toBe(SKY_MAX_PIXEL_RATIO);
    expect(extreme).toEqual(small);
  });

  it("never allocates more pixels as the device pixel ratio rises", () => {
    for (const fixture of fixtures) {
      let previous = { width: 0, height: 0 };
      for (const dpr of [1, 1.5, 2, 3, 4, 8]) {
        const frame = skyFrameBufferSize(fixture.width, fixture.height, dpr);
        expect(frame.width).toBeGreaterThanOrEqual(previous.width);
        expect(frame.height).toBeGreaterThanOrEqual(previous.height);
        previous = frame;
      }
    }
  });

  it("scales a large surface down rather than letting it exceed the budget", () => {
    const frame = skyFrameBufferSize(8000, 6000, 3);
    expect(frame.ratio).toBeLessThan(1);
    expect(frame.width).toBeLessThan(8000);
    expect(frame.height).toBeLessThan(6000);
    expect(frame.width * frame.height).toBeLessThanOrEqual(SKY_FRAME_PIXEL_BUDGET);
  });

  it("returns an empty frame for a surface with no area", () => {
    expect(skyFrameBufferSize(0, 640, 2)).toEqual({ width: 0, height: 0, ratio: 0 });
    expect(skyFrameBufferSize(320, 0, 2)).toEqual({ width: 0, height: 0, ratio: 0 });
    expect(skyFrameBufferSize(-1, 640, 2)).toEqual({ width: 0, height: 0, ratio: 0 });
  });

  it("treats a missing or invalid device pixel ratio as one", () => {
    expect(skyFrameBufferSize(320, 640, 0)).toEqual(skyFrameBufferSize(320, 640, 1));
    expect(skyFrameBufferSize(320, 640, Number.NaN)).toEqual(skyFrameBufferSize(320, 640, 1));
  });
});

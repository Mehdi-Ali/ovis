import { describe, expect, it } from "bun:test";

import { arrowStep, nearestSlide } from "./optionSwipe.ts";

describe("nearestSlide", () => {
  // four slides of 88 with a gap of 2 in a track of 100: the ends cannot reach the middle
  const slides = [0, 90, 180, 270].map((start) => ({ start, size: 88 }));
  it("is the slide in the middle, and the first and last at the ends", () => {
    expect([0, 84, 174, 258].map((scrolled) => nearestSlide(slides, scrolled, 100))).toEqual([0, 1, 2, 3]);
  });
  it("tells two wide slides apart although neither is ever in the middle", () => {
    const two = [{ start: 0, size: 62 }, { start: 64, size: 62 }];
    expect([0, 26].map((scrolled) => nearestSlide(two, scrolled, 100))).toEqual([0, 1]);
  });
});

describe("arrowStep", () => {
  const press = (key: string, held: object = {}, target: unknown = null) => arrowStep({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: target as EventTarget, ...held });
  it("steps on a bare Left or Right only", () => {
    expect([press("ArrowLeft"), press("ArrowRight"), press("ArrowUp"), press("Enter")]).toEqual([-1, 1, 0, 0]);
    expect(press("ArrowLeft", { altKey: true })).toBe(0);
  });
  it("leaves the arrows to a text field", () => {
    expect(press("ArrowRight", {}, { closest: () => ({}) })).toBe(0);
    expect(press("ArrowRight", {}, { closest: () => null })).toBe(1);
  });
});

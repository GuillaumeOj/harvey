import { expect, it } from "vitest";
import { edgePull } from "./useCardDrag";

it.each([
  [500, 0],
  [48, 0],
  [24, -0.5],
  [0, -1],
  [-300, -1],
  [976, 0.5],
  [1000, 1],
  [4000, 1],
])("a pointer at %d pulls the board by %d", (at, pull) => {
  expect(edgePull(at, 0, 1000, 48)).toBeCloseTo(pull);
});

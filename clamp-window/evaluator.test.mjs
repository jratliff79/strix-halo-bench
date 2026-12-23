import assert from "node:assert/strict";
import test from "node:test";
import { clampWindow } from "./window.mjs";

test("returns the overlap without changing an in-range window", () => {
  assert.deepEqual(clampWindow(3, 7, 0, 10), [3, 7]);
  assert.deepEqual(clampWindow(-4, 4, 0, 10), [0, 4]);
  assert.deepEqual(clampWindow(8, 14, 0, 10), [8, 10]);
});

test("uses null for disjoint windows and retains boundary points", () => {
  assert.equal(clampWindow(-5, -1, 0, 10), null);
  assert.equal(clampWindow(11, 12, 0, 10), null);
  assert.deepEqual(clampWindow(10, 12, 0, 10), [10, 10]);
});

test("rejects non-finite and reversed bounds", () => {
  assert.throws(() => clampWindow(0, Number.NaN, 0, 10), TypeError);
  assert.throws(() => clampWindow(3, 2, 0, 10), RangeError);
  assert.throws(() => clampWindow(1, 2, 10, 0), RangeError);
});

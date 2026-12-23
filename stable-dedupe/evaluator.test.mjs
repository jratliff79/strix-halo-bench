import assert from "node:assert/strict";
import test from "node:test";
import { stableDedupe } from "./dedupe.mjs";

test("deduplicates normalized values while preserving first display and order", () => {
  assert.deepEqual(
    stableDedupe([" Alpha ", "beta", "ALPHA", "beta   gamma", "Beta Gamma"]),
    ["Alpha", "beta", "beta gamma"],
  );
});

test("collapses all whitespace and skips blank values", () => {
  assert.deepEqual(stableDedupe(["a\t b", " A B ", "\n", "c"]), ["a b", "c"]);
});

test("does not mutate input and rejects non-string values", () => {
  const values = [" a ", "A"];
  assert.deepEqual(stableDedupe(values), ["a"]);
  assert.deepEqual(values, [" a ", "A"]);
  assert.throws(() => stableDedupe(["ok", 2]), TypeError);
});

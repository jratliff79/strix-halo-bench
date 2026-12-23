import assert from "node:assert/strict";
import test from "node:test";
import { parseRetryAfter } from "./retry-after.mjs";

test("parses non-negative integer seconds", () => {
  assert.equal(parseRetryAfter("0"), 0);
  assert.equal(parseRetryAfter("12"), 12_000);
});

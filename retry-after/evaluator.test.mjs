import assert from "node:assert/strict";
import test from "node:test";
import { parseRetryAfter } from "./retry-after.mjs";

const now = Date.parse("2026-08-14T12:00:00.000Z");

test("accepts exact decimal seconds only and caps the result", () => {
  assert.equal(parseRetryAfter(" 15 ", now), 15_000);
  assert.equal(parseRetryAfter("1.5", now), 0);
  assert.equal(parseRetryAfter("12 seconds", now), 0);
  assert.equal(parseRetryAfter("999999", now), 86_400_000);
});

test("parses future HTTP dates relative to the supplied clock", () => {
  assert.equal(parseRetryAfter("Fri, 14 Aug 2026 12:00:09 GMT", now), 9_000);
  assert.equal(parseRetryAfter("Sat, 15 Aug 2026 18:00:00 GMT", now), 86_400_000);
});

test("returns zero for invalid, negative, or past values", () => {
  assert.equal(parseRetryAfter("-2", now), 0);
  assert.equal(parseRetryAfter("not a date", now), 0);
  assert.equal(parseRetryAfter("Fri, 14 Aug 2026 11:59:59 GMT", now), 0);
  assert.equal(parseRetryAfter(null, now), 0);
});

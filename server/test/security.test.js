// Run from server/:  node --test test/security.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeRegex, parseAdminEmails, safeEqual } from "../src/utils/security.js";

test("safeEqual: equal strings match, anything else does not", () => {
  assert.equal(safeEqual("abc123", "abc123"), true);
  assert.equal(safeEqual("abc123", "abc124"), false);
  assert.equal(safeEqual("abc123", "abc12"), false); // different length must not throw
  assert.equal(safeEqual("abc123", undefined), false);
  assert.equal(safeEqual("", ""), false); // an empty signature is never valid
});

test("escapeRegex makes user search text literal", () => {
  const pattern = new RegExp(escapeRegex("a.b*(c)"), "i");
  assert.equal(pattern.test("a.b*(c)"), true);
  assert.equal(pattern.test("axbbbc"), false);
  // A catastrophic-backtracking pattern becomes harmless literal text.
  assert.equal(escapeRegex("(a+)+$"), "\\(a\\+\\)\\+\\$");
});

test("parseAdminEmails reads only the configured list", () => {
  assert.deepEqual(parseAdminEmails(" Admin@Example.com , ,second@test.dev "), [
    "admin@example.com",
    "second@test.dev",
  ]);
  assert.deepEqual(parseAdminEmails(undefined), []);
  assert.deepEqual(parseAdminEmails(""), []);
});

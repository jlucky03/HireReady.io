import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FOCUS_SKILLS,
  formToGoalsPayload,
  formatDaysAgo,
  formatPercent,
  goalsToForm,
  statusMeta,
  toggleFocusSkill,
} from "../src/utils/prepDisplay.js";

test("goals round-trip between server data and the form", () => {
  const form = goalsToForm({
    targetRole: "Backend Developer",
    targetCompanies: ["Acme", "Globex"],
    interviewDate: "2026-12-15T00:00:00.000Z",
    experienceLevel: "fresher",
    focusSkills: ["sql"],
  });
  assert.deepEqual(form, {
    targetRole: "Backend Developer",
    targetCompanies: "Acme, Globex",
    interviewDate: "2026-12-15",
    experienceLevel: "fresher",
    focusSkills: ["sql"],
  });
  assert.deepEqual(formToGoalsPayload(form).payload, {
    targetRole: "Backend Developer",
    targetCompanies: ["Acme", "Globex"],
    interviewDate: "2026-12-15",
    experienceLevel: "fresher",
    focusSkills: ["sql"],
  });
});

test("empty goals give an empty form and a payload that clears the date", () => {
  const form = goalsToForm(undefined);
  assert.equal(form.interviewDate, "");
  assert.equal(formToGoalsPayload(form).payload.interviewDate, null);
});

test("company list is trimmed, de-duplicated and limited like on the server", () => {
  assert.deepEqual(formToGoalsPayload({ targetCompanies: " Acme ,, acme2, Acme " }).payload.targetCompanies, ["Acme", "acme2"]);
  assert.match(formToGoalsPayload({ targetCompanies: "a,b,c,d,e,f" }).error, /at most 5/);
  assert.match(formToGoalsPayload({ targetCompanies: "x".repeat(61) }).error, /60 characters/);
  assert.match(formToGoalsPayload({ targetRole: "r".repeat(101) }).error, /100 characters/);
});

test("focus skills toggle and never exceed the maximum", () => {
  assert.deepEqual(toggleFocusSkill([], "sql"), ["sql"]);
  assert.deepEqual(toggleFocusSkill(["sql"], "sql"), []);
  const full = Array.from({ length: MAX_FOCUS_SKILLS }, (_, i) => `s${i}`);
  assert.equal(toggleFocusSkill(full, "extra").length, MAX_FOCUS_SKILLS);
});

test("formatting helpers", () => {
  const now = new Date("2026-06-10T12:00:00Z");
  assert.equal(formatDaysAgo("2026-06-10T08:00:00Z", now), "today");
  assert.equal(formatDaysAgo("2026-06-09T08:00:00Z", now), "1 day ago");
  assert.equal(formatDaysAgo("2026-05-31T12:00:00Z", now), "10 days ago");
  assert.equal(formatDaysAgo(null, now), "");
  assert.equal(formatPercent(0.666), "67%");
  assert.equal(statusMeta("weak").label, "Needs work");
  assert.equal(statusMeta("unknown").label, "Not enough evidence");
});

test("learning-loop formatting", async () => {
  const { formatChange, describeLoopSummary, outcomeMeta } = await import("../src/utils/prepDisplay.js");
  assert.deepEqual([12, -5, 0, null].map(formatChange), ["+12", "−5", "0", ""]);
  assert.equal(describeLoopSummary({ sessions: 0 }), "No practice sessions yet.");
  assert.equal(describeLoopSummary({ sessions: 1, measured: 0 }), "1 practice session, 0 retested.");
  assert.equal(
    describeLoopSummary({ sessions: 3, measured: 2, improved: 1, noChange: 1, declined: 0, meanChange: 17.5 }),
    "3 practice sessions, 2 retested: 1 improved, 1 no clear change, 0 declined (average +17.5 points)."
  );
  assert.equal(outcomeMeta("improved").label, "Improved");
  assert.equal(outcomeMeta("weird").label, "No evidence");
});

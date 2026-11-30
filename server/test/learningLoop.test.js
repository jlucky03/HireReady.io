import test from "node:test";
import assert from "node:assert/strict";
import { analysePractice, buildLearningLoop, classifyChange } from "../src/services/learningLoop.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-06-20T00:00:00Z");
const at = (daysAgo) => new Date(NOW.getTime() - daysAgo * DAY);
const rows = (interview, daysAgo, scores, skill = "sql") =>
  scores.map((score, i) => ({ interview, skill, score, questionIndex: i, difficulty: "medium", quality: "partial", evidenceMissing: false, occurredAt: at(daysAgo) }));
const practice = (id, daysAgo, extra = {}) => ({
  _id: id, skill: "sql", difficulty: "medium", createdAt: at(daysAgo), practiceLink: { fromPlan: true, rank: 1, kind: "fix_weakness" }, ...extra,
});

test("change thresholds", () => {
  assert.deepEqual([10, 9, 0, -9, -10, null].map(classifyChange), ["improved", "no_change", "no_change", "no_change", "declined", null]);
});

test("baseline before practice, session score and the next interview as retest", () => {
  const evidence = [
    ...rows("base", 10, [20, 30]), // baseline 25
    ...rows("P", 8, [50, 50]), // practice session
    ...rows("R", 5, [70, 80]), // retest 75
    ...rows("later", 1, [10]), // not the retest: only the NEXT interview counts
    ...rows("other-skill", 5, [0], "react"),
  ];
  const r = analysePractice(practice("P", 8), evidence);
  assert.deepEqual(r.baseline, { level: 25, status: "weak", evidenceCount: 2, source: "before_practice" });
  assert.equal(r.sessionScore, 50);
  assert.equal(r.retest.interviewId, "R");
  assert.equal(r.retest.score, 75);
  assert.equal(r.retest.daysAfter, 3);
  assert.equal(r.delta, 50);
  assert.equal(r.outcome, "improved");
  assert.equal(r.fromPlan, true);
});

test("a first-ever practice is its own baseline; no retest yet means awaiting", () => {
  const evidence = [...rows("P", 3, [40, 40])];
  const r = analysePractice(practice("P", 3), evidence);
  assert.deepEqual(r.baseline, { level: 40, status: null, evidenceCount: 0, source: "practice_session" });
  assert.equal(r.outcome, "awaiting_retest");
  assert.equal(r.delta, null);
  assert.equal(analysePractice(practice("P", 3), []).outcome, "no_evidence");
});

test("summary splits sessions that followed the plan from those that did not", () => {
  const evidence = [
    ...rows("b1", 20, [20]), ...rows("P1", 15, [40]), ...rows("R1", 10, [60]), // +40 (from plan)
    ...rows("P2", 5, [50], "react"), ...rows("R2", 2, [45], "react"), // −5 (own baseline 50)
  ];
  const loop = buildLearningLoop({
    practices: [practice("P1", 15), practice("P2", 5, { skill: "react", practiceLink: { fromPlan: false } })],
    evidence,
    now: NOW,
  });
  assert.deepEqual(loop.practices.map((p) => p.interviewId), ["P2", "P1"], "newest first");
  assert.deepEqual(loop.summary.all, { sessions: 2, measured: 2, improved: 1, noChange: 1, declined: 0, meanChange: 17.5 });
  assert.equal(loop.summary.fromPlan.meanChange, 40);
  assert.equal(loop.summary.notFromPlan.meanChange, -5);
  assert.match(loop.caveat, /regression to the mean/);
});

test("a retest becomes due 2+ days after the latest unretested practice of a skill", () => {
  const evidence = [...rows("P1", 5, [30]), ...rows("P2", 1, [30], "react")];
  const loop = buildLearningLoop({
    practices: [practice("P1", 5), practice("P2", 1, { skill: "react" })],
    evidence,
    now: NOW,
  });
  assert.deepEqual(loop.retestDue.map((r) => [r.skill, r.daysSince]), [["sql", 5]]);
  assert.deepEqual(loop.retestDue[0].practice, { mode: "skill_practice", skill: "sql", topic: "SQL", difficulty: "medium" });
  assert.match(loop.notes[0], /after a retest/);
});

test("empty history gives an honest note", () => {
  const loop = buildLearningLoop({ practices: [], evidence: [], now: NOW });
  assert.equal(loop.summary.all.sessions, 0);
  assert.equal(loop.summary.all.meanChange, null);
  assert.match(loop.notes[0], /No practice sessions yet/);
});

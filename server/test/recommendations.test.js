import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRecommendations,
  daysUntil,
  difficultyForLevel,
  topMissingConcepts,
} from "../src/services/recommendations.js";

const NOW = new Date("2026-06-01T00:00:00Z");
const daysAgo = (d) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
const state = (skill, status, level, extra = {}) => ({
  skill, status, level, confidence: 0.6, evidenceCount: 3, interviewCount: 2, lastEvidenceAt: daysAgo(2), trend: "stable", ...extra,
});
const ranked = (result) => result.items.map((i) => i.skill);

test("weak skills come first, then developing, then undecided; recent strong skills are left out with a reason", () => {
  const result = buildRecommendations({
    skills: [state("react", "strong", 85), state("sql", "weak", 20), state("caching", "developing", 55), state("dbms", "insufficient_evidence", 30, { evidenceCount: 1 })],
    now: NOW,
  });
  assert.deepEqual(ranked(result), ["sql", "caching", "dbms"]);
  assert.equal(result.items[0].priority, 124); // 100 + 0.3 * 80
  assert.equal(result.items[0].kind, "fix_weakness");
  assert.match(result.items[0].reasons[0], /Weak: 20\/100 across 3 answers in 2 interviews/);
  assert.deepEqual(result.excluded.map((e) => e.skill), ["react"]);
  assert.match(result.excluded[0].reason, /Strong \(85\/100\) and practised 2 days ago/);
  assert.deepEqual(result.items.map((i) => i.rank), [1, 2, 3]);
});

test("a strong skill not practised for 30+ days comes back as a low-priority refresher", () => {
  const result = buildRecommendations({ skills: [state("react", "strong", 85, { lastEvidenceAt: daysAgo(40) })], now: NOW });
  assert.equal(result.items[0].kind, "maintain");
  assert.match(result.items[0].reasons[0], /40 days ago/);
  assert.equal(result.items[0].practice.difficulty, "hard");
});

test("focus skills, 'needs practice' and a declining trend raise priority, each with its reason", () => {
  const base = [state("sql", "developing", 50), state("caching", "developing", 50)];
  const plain = buildRecommendations({ skills: base, now: NOW });
  assert.equal(plain.items[0].priority, plain.items[1].priority, "equal without bonuses (tie broken by name)");

  const focus = buildRecommendations({ skills: base, goals: { focusSkills: ["sql"] }, now: NOW });
  assert.equal(focus.items[0].skill, "sql");
  assert.equal(focus.items[0].priority, 60 + 15 + 25);
  assert.ok(focus.items[0].reasons.includes("It is one of your focus skills."));

  const declining = buildRecommendations({ skills: [state("sql", "developing", 50, { trend: "declining" })], now: NOW });
  assert.equal(declining.items[0].priority, 90);
  assert.ok(declining.items[0].reasons.some((r) => /scored lower/.test(r)));

  const needs = buildRecommendations({ skills: base, overrides: [{ skill: "caching", status: "needs_practice" }], now: NOW });
  assert.equal(needs.items[0].skill, "caching");
  assert.equal(needs.items[0].priority, 95);
});

test("user corrections: 'not relevant' removes a skill, 'confident' halves it but keeps the evidence visible", () => {
  const skills = [state("sql", "weak", 20), state("caching", "weak", 20)];
  const result = buildRecommendations({
    skills,
    overrides: [{ skill: "sql", status: "not_relevant" }, { skill: "caching", status: "confident" }],
    now: NOW,
  });
  assert.deepEqual(result.excluded.map((e) => [e.skill, e.reason]), [["sql", "You marked this skill as not relevant."]]);
  assert.equal(result.items[0].skill, "caching");
  assert.equal(result.items[0].priority, 62); // 124 * 0.5
  assert.equal(result.items[0].status, "weak");
  assert.ok(result.items[0].reasons.some((r) => /retest will settle it/.test(r)));
});

test("focus or 'needs practice' skills with no evidence are suggested as first tests", () => {
  const result = buildRecommendations({
    skills: [],
    goals: { focusSkills: ["system_design", "other"], experienceLevel: "fresher" },
    overrides: [{ skill: "docker_devops", status: "needs_practice" }, { skill: "cloud", status: "not_relevant" }],
    now: NOW,
  });
  assert.deepEqual(ranked(result), ["system_design", "docker_devops"]);
  assert.equal(result.items[0].status, "untested");
  assert.equal(result.items[0].priority, 75);
  assert.equal(result.items[0].practice.difficulty, "easy", "freshers start easy");
  assert.equal(result.items[1].priority, 70);
});

test("an interview within 14 days shortens the plan to 3 items; a past date is ignored", () => {
  const skills = ["sql", "dbms", "caching", "react", "nodejs", "oop"].map((s, i) => state(s, "weak", 10 + i));
  const normal = buildRecommendations({ skills, now: NOW });
  assert.equal(normal.items.length, 5);
  assert.equal(normal.moreAvailable, 1);
  const urgent = buildRecommendations({ skills, goals: { interviewDate: new Date("2026-06-08T00:00:00Z") }, now: NOW });
  assert.equal(urgent.daysToInterview, 7);
  assert.equal(urgent.items.length, 3);
  assert.match(urgent.notes[0], /in 7 days/);
  const past = buildRecommendations({ skills, goals: { interviewDate: new Date("2026-05-01T00:00:00Z") }, now: NOW });
  assert.equal(past.daysToInterview, null);
  assert.equal(past.items.length, 5);
});

test("an empty memory gives an honest note instead of invented advice", () => {
  const result = buildRecommendations({ skills: [], now: NOW });
  assert.deepEqual(result.items, []);
  assert.match(result.notes[0], /Complete an interview/);
});

test("missing concepts are ranked by how often and how recently they were missed", () => {
  const evidence = [
    { skill: "sql", difficulty: "medium", occurredAt: NOW, missingConcepts: ["Indexes", "joins"] },
    { skill: "sql", difficulty: "medium", occurredAt: NOW, missingConcepts: ["indexes ", "normalisation"] },
    { skill: "sql", difficulty: "medium", occurredAt: daysAgo(200), missingConcepts: ["transactions", "transactions"] },
  ];
  assert.deepEqual(topMissingConcepts(evidence, NOW), ["Indexes", "joins", "normalisation"]);
  const result = buildRecommendations({ skills: [state("sql", "weak", 20)], evidence, now: NOW });
  assert.deepEqual(result.items[0].focusConcepts, ["Indexes", "joins", "normalisation"]);
});

test("practice difficulty follows the level; date helper", () => {
  assert.deepEqual([0, 34, 35, 69, 70, 100].map(difficultyForLevel), ["easy", "easy", "medium", "medium", "hard", "hard"]);
  assert.equal(daysUntil(null, NOW), null);
  assert.equal(daysUntil(new Date("2026-06-01T12:00:00Z"), NOW), 1);
});

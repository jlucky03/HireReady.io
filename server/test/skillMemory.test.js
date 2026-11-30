import test from "node:test";
import assert from "node:assert/strict";
import {
  MEMORY_RULES,
  buildEvidenceRows,
  buildSkillProfile,
  computeSkillState,
  evidenceWeight,
} from "../src/services/skillMemory.js";

const NOW = new Date("2026-06-01T00:00:00Z");
const daysAgo = (d) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
const ev = (overrides = {}) => ({
  interview: "i1",
  skill: "sql",
  difficulty: "medium",
  score: 50,
  quality: "partial",
  evidenceMissing: false,
  occurredAt: NOW,
  ...overrides,
});

test("weight: harder, recent and verified evidence counts more", () => {
  assert.equal(evidenceWeight(ev(), NOW), 1);
  assert.equal(evidenceWeight(ev({ difficulty: "hard" }), NOW), 1.25);
  assert.equal(evidenceWeight(ev({ difficulty: "easy" }), NOW), 0.8);
  assert.equal(evidenceWeight(ev({ occurredAt: daysAgo(MEMORY_RULES.recencyHalfLifeDays) }), NOW), 0.5);
  assert.equal(evidenceWeight(ev({ evidenceMissing: true }), NOW), 0.5);
  // A "no answer" is not uncertain evidence: it counts in full.
  assert.equal(evidenceWeight(ev({ evidenceMissing: true, quality: "no_answer", score: 0 }), NOW), 1);
});

test("one bad answer never labels a skill weak", () => {
  const state = computeSkillState("sql", [ev({ score: 0, quality: "no_answer" })], NOW);
  assert.equal(state.status, "insufficient_evidence");
  assert.equal(state.level, 0);
  assert.equal(state.evidenceCount, 1);
});

test("repeated weak evidence does label a skill weak; thresholds for strong/developing", () => {
  assert.equal(computeSkillState("sql", [ev({ score: 10 }), ev({ score: 20 })], NOW).status, "weak");
  assert.equal(computeSkillState("sql", [ev({ score: 80 }), ev({ score: 70 })], NOW).status, "strong");
  assert.equal(computeSkillState("sql", [ev({ score: 50 }), ev({ score: 60 })], NOW).status, "developing");
  // Boundaries: 70 is strong, 45 is developing, 44 is weak.
  assert.equal(computeSkillState("sql", [ev({ score: 70 }), ev({ score: 70 })], NOW).status, "strong");
  assert.equal(computeSkillState("sql", [ev({ score: 45 }), ev({ score: 45 })], NOW).status, "developing");
  assert.equal(computeSkillState("sql", [ev({ score: 44 }), ev({ score: 44 })], NOW).status, "weak");
});

test("confidence grows with evidence and too little weighted evidence stays undecided", () => {
  const two = computeSkillState("sql", [ev(), ev()], NOW);
  const six = computeSkillState("sql", Array.from({ length: 6 }, () => ev()), NOW);
  assert.equal(two.confidence, 0.5); // 2 / (2 + 2)
  assert.equal(six.confidence, 0.75); // 6 / (6 + 2)
  // Two unverified answers (weight 0.5 each) are not enough to decide.
  const unverified = computeSkillState("sql", [ev({ evidenceMissing: true, score: 10 }), ev({ evidenceMissing: true, score: 10 })], NOW);
  assert.equal(unverified.status, "insufficient_evidence");
});

test("old evidence fades: an old weak result is outweighed by recent strong ones and alone becomes undecided", () => {
  const mixed = computeSkillState(
    "sql",
    [ev({ score: 0, occurredAt: daysAgo(90) }), ev({ score: 0, occurredAt: daysAgo(90) }), ev({ score: 80 }), ev({ score: 80 })],
    NOW
  );
  assert.equal(mixed.level, 64); // (0*0.25*2 + 80*1*2) / 2.5
  const oldOnly = computeSkillState("sql", [ev({ score: 0, occurredAt: daysAgo(120) }), ev({ score: 0, occurredAt: daysAgo(120) })], NOW);
  assert.equal(oldOnly.status, "insufficient_evidence");
});

test("a hard question weighs more than an easy one in the level", () => {
  const state = computeSkillState("sql", [ev({ difficulty: "hard", score: 80 }), ev({ difficulty: "easy", score: 40 })], NOW);
  assert.equal(state.level, 64); // (80*1.25 + 40*0.8) / 2.05 = 64.4 (plain average would be 60)
});

test("trend compares the latest interview with earlier interviews", () => {
  const rows = [
    ev({ interview: "a", score: 30, occurredAt: daysAgo(10) }),
    ev({ interview: "a", score: 40, occurredAt: daysAgo(10) }),
    ev({ interview: "b", score: 60, occurredAt: daysAgo(1) }),
  ];
  assert.equal(computeSkillState("sql", rows, NOW).trend, "improving");
  assert.equal(computeSkillState("sql", rows.slice(0, 2), NOW).trend, null, "one interview: no trend");
  rows[2].score = 20;
  assert.equal(computeSkillState("sql", rows, NOW).trend, "declining");
  rows[2].score = 40;
  assert.equal(computeSkillState("sql", rows, NOW).trend, "stable");
});

test("profile groups by skill, skips 'other' and lists the weakest first", () => {
  const profile = buildSkillProfile(
    [
      ev({ skill: "react", score: 90 }), ev({ skill: "react", score: 90 }),
      ev({ skill: "sql", score: 10 }), ev({ skill: "sql", score: 10 }),
      ev({ skill: "caching", score: 0 }),
      ev({ skill: "other", score: 0 }), ev({ skill: "made-up", score: 0 }),
    ],
    NOW
  );
  assert.deepEqual(profile.map((s) => [s.skill, s.status]), [
    ["sql", "weak"],
    ["react", "strong"],
    ["caching", "insufficient_evidence"],
  ]);
});

test("evidence rows come only from evaluated questions and keep the evaluation facts", () => {
  const interview = {
    _id: "int1", user: "u1", topic: "Databases", difficulty: "hard", createdAt: daysAgo(2),
    evaluationVersion: "evaluation-v2", scoringVersion: "scoring-v1",
    questions: [
      { question: "q0", answer: "a", evaluation: { skill: "sql", difficulty: "hard", score: 75, quality: "adequate", evidenceMissing: false, missingConcepts: ["indexes"] } },
      { question: "q1", answer: "b" }, // older interview format: no evaluation
      { question: "q2", answer: "c", evaluation: { skill: "other", score: 50 } },
      { question: "q3", answer: "d", evaluation: { skill: "dbms", score: 40, quality: "partial", evidenceMissing: true } },
    ],
  };
  const rows = buildEvidenceRows(interview);
  assert.deepEqual(rows.map((r) => [r.questionIndex, r.skill, r.score]), [[0, "sql", 75], [3, "dbms", 40]]);
  assert.equal(rows[0].difficulty, "hard");
  assert.deepEqual(rows[0].missingConcepts, ["indexes"]);
  assert.equal(rows[1].difficulty, "hard", "falls back to the interview difficulty");
  assert.equal(rows[1].evidenceMissing, true);
  assert.equal(rows[0].occurredAt, interview.createdAt);
});

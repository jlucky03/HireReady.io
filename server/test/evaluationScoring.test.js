// Run from server/:  node --test test/evaluationScoring.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_EVIDENCE_SCORE_CAP,
  aggregateScores,
  finalizeQuestionEvaluation,
  isMeaningfulAnswer,
  parseEvaluationOutput,
  rubricToScore,
  validateQuotes,
} from "../src/services/evaluationScoring.js";
import { normalizeSkillKey } from "../src/services/skillTaxonomy.js";

const ANSWER =
  "I would cache user sessions in Redis with a TTL, and invalidate the key on every write so readers never see stale data.";

const aiQuestion = (overrides = {}) => ({
  index: 0,
  skill: "caching",
  quality: "adequate",
  rubric: { correctness: 3, understanding: 3, completeness: 2, reasoning: 3, practical: 3 },
  correctConcepts: ["TTL"],
  incorrectConcepts: [],
  missingConcepts: ["cache stampede"],
  evidenceQuotes: ["invalidate the key on every write"],
  explanation: "Good.",
  improvement: "Mention stampedes.",
  idealAnswer: "Model answer.",
  ...overrides,
});

const validReply = (count, questionOverrides = {}) =>
  JSON.stringify({
    questions: Array.from({ length: count }, (_, index) => aiQuestion({ index, ...questionOverrides })),
    summary: "Summary.",
    strengths: ["a"],
    weaknesses: ["b"],
    suggestions: ["c"],
  });

test("quotes must really appear in the answer (punctuation and case ignored)", () => {
  const { valid, dropped } = validateQuotes(
    [
      "invalidate the key on every write",          // exact
      "Cache user sessions in REDIS, with a TTL",   // case/punctuation differ -> still real
      "I used consistent hashing across shards",    // invented
      "TTL",                                         // too short to be evidence
      "on every wri",                                // partial word, not a real phrase
    ],
    ANSWER
  );
  assert.deepEqual(valid, ["invalidate the key on every write", "Cache user sessions in REDIS, with a TTL"]);
  assert.equal(dropped, 3);
});

test("rubric 0-4 x 5 dimensions maps to 0-100", () => {
  const all = (n) => ({ correctness: n, understanding: n, completeness: n, reasoning: n, practical: n });
  assert.equal(rubricToScore(all(0)), 0);
  assert.equal(rubricToScore(all(2)), 50);
  assert.equal(rubricToScore(all(4)), 100);
  assert.equal(rubricToScore({ correctness: 3, understanding: 3, completeness: 2, reasoning: 3, practical: 3 }), 70);
});

test("a supported answer keeps its rubric score and verified quotes", () => {
  const result = finalizeQuestionEvaluation(aiQuestion(), ANSWER);
  assert.equal(result.score, 70);
  assert.equal(result.quality, "adequate");
  assert.equal(result.evidenceMissing, false);
  assert.deepEqual(result.evidenceQuotes, ["invalidate the key on every write"]);
});

test("no valid evidence: score capped and 'adequate'/'strong' downgraded", () => {
  const full = { correctness: 4, understanding: 4, completeness: 4, reasoning: 4, practical: 4 };
  const result = finalizeQuestionEvaluation(
    aiQuestion({ quality: "strong", rubric: full, evidenceQuotes: ["something the candidate never said"] }),
    ANSWER
  );
  assert.equal(result.score, NO_EVIDENCE_SCORE_CAP);
  assert.equal(result.quality, "partial");
  assert.equal(result.evidenceMissing, true);
  assert.equal(result.droppedQuoteCount, 1);
});

test("blank or meaningless answers score 0 whatever the AI says", () => {
  for (const answer of ["", "idk", "yes yes yes yes yes yes yes"]) {
    assert.equal(isMeaningfulAnswer(answer), false, answer);
    const result = finalizeQuestionEvaluation(aiQuestion({ quality: "strong" }), answer);
    assert.equal(result.score, 0);
    assert.equal(result.quality, "no_answer");
    assert.deepEqual(result.evidenceQuotes, []);
  }
});

test("final score is the server-computed average of question scores", () => {
  const evaluations = [
    { score: 70, rubric: { correctness: 3, understanding: 3, completeness: 2, reasoning: 3, practical: 3 } },
    { score: 0, rubric: { correctness: 0, understanding: 0, completeness: 0, reasoning: 0, practical: 0 } },
    { score: 50, rubric: { correctness: 2, understanding: 2, completeness: 2, reasoning: 2, practical: 2 } },
  ];
  const { score, rubricAverages } = aggregateScores(evaluations);
  assert.equal(score, 40); // (70 + 0 + 50) / 3
  assert.deepEqual(rubricAverages, { correctness: 1.7, understanding: 1.7, completeness: 1.3, reasoning: 1.7, practical: 1.7 });
  assert.equal(aggregateScores([]).score, 0);
});

test("AI output: valid reply parsed and ordered by question index", () => {
  const reply = JSON.parse(validReply(3));
  reply.questions.reverse();
  const parsed = parseEvaluationOutput(JSON.stringify(reply), 3);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.questions.map((q) => q.index), [0, 1, 2]);
});

test("AI output: out-of-range values are clamped, unknown skills become 'other', lists are capped", () => {
  const parsed = parseEvaluationOutput(
    validReply(1, {
      skill: "Quantum Juggling",
      quality: "amazing",
      rubric: { correctness: 9, understanding: -3, completeness: "2", reasoning: 2.6 },
      correctConcepts: ["a", "b", "c", "d", "e", "f", "g", 42, ""],
    }),
    1
  );
  assert.equal(parsed.ok, true);
  const q = parsed.data.questions[0];
  assert.equal(q.skill, "other");
  assert.equal(q.quality, "partial");
  assert.deepEqual(q.rubric, { correctness: 4, understanding: 0, completeness: 2, reasoning: 3, practical: 0 });
  assert.deepEqual(q.correctConcepts, ["a", "b", "c", "d", "e"]);
});

test("AI output: missing questions, wrong shape or non-JSON are rejected", () => {
  assert.equal(parseEvaluationOutput(validReply(4), 5).ok, false);
  assert.match(parseEvaluationOutput(validReply(4), 5).reason, /question 5/);
  assert.equal(parseEvaluationOutput("not json", 1).ok, false);
  assert.equal(parseEvaluationOutput(JSON.stringify({ score: 80 }), 1).ok, false);
  assert.equal(parseEvaluationOutput("```json\n" + validReply(1) + "\n```", 1).ok, true, "code fences tolerated");
});

test("skill keys are normalised to the taxonomy", () => {
  assert.equal(normalizeSkillKey("Caching"), "caching");
  assert.equal(normalizeSkillKey(" system_design "), "system_design");
  assert.equal(normalizeSkillKey("made-up"), "other");
  assert.equal(normalizeSkillKey(undefined), "other");
});

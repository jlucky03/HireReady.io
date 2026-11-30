// Preparation memory rules (pure functions, no database).
//
// Every evaluated answer becomes one piece of skill evidence. A skill's state is a
// weighted average of its evidence, where each piece counts more when it is:
//   - harder   (a hard question says more than an easy one),
//   - recent   (old evidence fades with a half-life, so the memory follows progress),
//   - verified (an answer whose grading had no verifiable quote counts half).
// A status is only given once there is enough evidence, so one bad answer can never
// label a skill "weak".

import { normalizeSkillKey } from "./skillTaxonomy.js";

export const MEMORY_VERSION = "memory-v1";

export const MEMORY_RULES = Object.freeze({
  difficultyWeight: Object.freeze({ easy: 0.8, medium: 1, hard: 1.25 }),
  recencyHalfLifeDays: 45,
  unverifiedWeight: 0.5,
  confidenceK: 2, // confidence = W / (W + K), W = total evidence weight
  minEvidence: 2, // answers needed before any status
  minConfidence: 0.4, // ≈ 1.33 units of full-weight evidence
  strongAt: 70,
  weakBelow: 45,
  trendDelta: 10, // points between latest and earlier interviews to call a trend
  maxEvidenceRows: 500, // newest rows used per user
});

export const SKILL_STATUSES = ["weak", "developing", "strong", "insufficient_evidence"];
const STATUS_ORDER = { weak: 0, developing: 1, strong: 2, insufficient_evidence: 3 };
const DAY_MS = 24 * 60 * 60 * 1000;

const round = (value, places = 0) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** One evidence row per evaluated question of a completed interview (skill "other" is skipped). */
export const buildEvidenceRows = (interview) =>
  (interview.questions || []).flatMap((question, questionIndex) => {
    const evaluation = question.evaluation;
    if (!evaluation || typeof evaluation.score !== "number") return [];
    const skill = normalizeSkillKey(evaluation.skill);
    if (skill === "other") return [];
    return [
      {
        user: interview.user,
        interview: interview._id,
        questionIndex,
        skill,
        topic: String(interview.topic || "").slice(0, 100),
        difficulty: evaluation.difficulty || interview.difficulty || "medium",
        score: evaluation.score,
        quality: evaluation.quality || "",
        evidenceMissing: Boolean(evaluation.evidenceMissing),
        missingConcepts: (evaluation.missingConcepts || []).slice(0, 5),
        evaluationVersion: interview.evaluationVersion || "",
        scoringVersion: interview.scoringVersion || "",
        occurredAt: interview.createdAt || new Date(),
      },
    ];
  });

/** How much one piece of evidence counts at time `now` (0..1.25). */
export const evidenceWeight = (evidence, now = new Date()) => {
  const rules = MEMORY_RULES;
  const difficulty = rules.difficultyWeight[evidence.difficulty] ?? 1;
  const ageDays = Math.max(0, (new Date(now) - new Date(evidence.occurredAt)) / DAY_MS);
  const recency = 0.5 ** (ageDays / rules.recencyHalfLifeDays);
  const unverified = evidence.evidenceMissing && evidence.quality !== "no_answer";
  return difficulty * recency * (unverified ? rules.unverifiedWeight : 1);
};

/** Latest interview's mean score versus the mean of earlier interviews (null if only one). */
const computeTrend = (evidence) => {
  const byInterview = new Map();
  for (const e of evidence) {
    const key = String(e.interview);
    if (!byInterview.has(key)) byInterview.set(key, { at: new Date(e.occurredAt), scores: [] });
    byInterview.get(key).scores.push(e.score);
  }
  const sessions = [...byInterview.values()].sort((a, b) => a.at - b.at);
  if (sessions.length < 2) return null;
  const latest = mean(sessions.at(-1).scores);
  const earlier = mean(sessions.slice(0, -1).map((s) => mean(s.scores)));
  if (latest - earlier >= MEMORY_RULES.trendDelta) return "improving";
  if (earlier - latest >= MEMORY_RULES.trendDelta) return "declining";
  return "stable";
};

/** State of one skill from its evidence rows. */
export const computeSkillState = (skill, evidence, now = new Date()) => {
  const rules = MEMORY_RULES;
  const weights = evidence.map((e) => evidenceWeight(e, now));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const level = totalWeight > 0 ? round(evidence.reduce((sum, e, i) => sum + e.score * weights[i], 0) / totalWeight) : 0;
  const confidence = round(totalWeight / (totalWeight + rules.confidenceK), 2);

  let status = "insufficient_evidence";
  if (evidence.length >= rules.minEvidence && confidence >= rules.minConfidence) {
    if (level >= rules.strongAt) status = "strong";
    else if (level < rules.weakBelow) status = "weak";
    else status = "developing";
  }

  const lastEvidenceAt = evidence.reduce(
    (latest, e) => (new Date(e.occurredAt) > latest ? new Date(e.occurredAt) : latest),
    new Date(0)
  );

  return {
    skill,
    status,
    level,
    confidence,
    evidenceCount: evidence.length,
    interviewCount: new Set(evidence.map((e) => String(e.interview))).size,
    lastEvidenceAt,
    trend: computeTrend(evidence),
  };
};

/** Skill states for every skill that has evidence, weakest first. */
export const buildSkillProfile = (evidenceRows, now = new Date()) => {
  const bySkill = new Map();
  for (const row of evidenceRows) {
    const skill = normalizeSkillKey(row.skill);
    if (skill === "other") continue;
    if (!bySkill.has(skill)) bySkill.set(skill, []);
    bySkill.get(skill).push(row);
  }
  return [...bySkill.entries()]
    .map(([skill, rows]) => computeSkillState(skill, rows, now))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.level - b.level);
};

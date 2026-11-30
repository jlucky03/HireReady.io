// Learning loop (pure functions, no database, no AI): did practice help?
//
// For every completed skill-practice interview P on skill S:
//   baseline = level of S just before P (memory rules, from evidence before P);
//              if S had no evidence yet, P's own score is the baseline
//   retest   = the NEXT interview after P with evidence for S (its mean score)
//   change   = retest − baseline  → improved (≥ +10), declined (≤ −10), otherwise no change
// Everything is recomputed from evidence, so results are reproducible. The only stored
// input is P.practiceLink: whether P followed the practice plan (and its rank/kind then).

import { computeSkillState } from "./skillMemory.js";
import { SKILLS } from "./skillTaxonomy.js";

export const LEARNING_LOOP_VERSION = "learning-loop-v1";

export const LOOP_RULES = Object.freeze({
  changeThreshold: 10, // same size as the memory trend threshold
  retestAfterDays: 2, // a retest the same day mostly measures short-term recall
});

const DAY_MS = 24 * 60 * 60 * 1000;
const SKILL_NAMES = new Map(SKILLS.map((s) => [s.key, s.name]));
const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
const round1 = (value) => Math.round(value * 10) / 10;

export const classifyChange = (delta) => {
  if (delta === null || delta === undefined) return null;
  if (delta >= LOOP_RULES.changeThreshold) return "improved";
  if (delta <= -LOOP_RULES.changeThreshold) return "declined";
  return "no_change";
};

/** Before / session / retest for one practice interview. */
export const analysePractice = (practice, evidence) => {
  const id = String(practice._id);
  const at = new Date(practice.createdAt);
  const skill = practice.skill;
  const rows = evidence.filter((e) => e.skill === skill);

  const before = rows.filter((e) => String(e.interview) !== id && new Date(e.occurredAt) < at);
  const session = rows.filter((e) => String(e.interview) === id);
  const later = rows.filter((e) => String(e.interview) !== id && new Date(e.occurredAt) > at);

  const baselineState = before.length ? computeSkillState(skill, before, at) : null;
  const sessionScore = session.length ? Math.round(mean(session.map((e) => e.score))) : null;

  // The retest is the earliest later interview that produced evidence for this skill.
  let retest = null;
  if (later.length) {
    const firstAt = Math.min(...later.map((e) => new Date(e.occurredAt).getTime()));
    const firstId = String(later.find((e) => new Date(e.occurredAt).getTime() === firstAt).interview);
    const retestRows = later.filter((e) => String(e.interview) === firstId);
    retest = {
      interviewId: firstId,
      score: Math.round(mean(retestRows.map((e) => e.score))),
      at: new Date(firstAt),
      daysAfter: Math.floor((firstAt - at.getTime()) / DAY_MS),
    };
  }

  const baseline = baselineState
    ? { level: baselineState.level, status: baselineState.status, evidenceCount: baselineState.evidenceCount, source: "before_practice" }
    : sessionScore !== null
      ? { level: sessionScore, status: null, evidenceCount: 0, source: "practice_session" }
      : null;

  const delta = baseline && retest ? retest.score - baseline.level : null;
  let outcome;
  if (!baseline) outcome = "no_evidence";
  else if (!retest) outcome = "awaiting_retest";
  else outcome = classifyChange(delta);

  const link = practice.practiceLink || {};
  return {
    interviewId: id,
    skill,
    name: SKILL_NAMES.get(skill) || skill,
    difficulty: practice.difficulty,
    practisedAt: at,
    fromPlan: Boolean(link.fromPlan),
    planRank: link.rank ?? null,
    planKind: link.kind || "",
    baseline,
    sessionScore,
    retest,
    delta,
    outcome,
  };
};

const summarize = (results) => {
  const measured = results.filter((r) => r.delta !== null);
  const count = (outcome) => measured.filter((r) => r.outcome === outcome).length;
  return {
    sessions: results.length,
    measured: measured.length,
    improved: count("improved"),
    noChange: count("no_change"),
    declined: count("declined"),
    meanChange: measured.length ? round1(mean(measured.map((r) => r.delta))) : null,
  };
};

/**
 * @param {{practices: object[], evidence: object[], now?: Date}} input
 *   practices: completed skill_practice interviews ({_id, skill, difficulty, createdAt, practiceLink})
 */
export const buildLearningLoop = ({ practices = [], evidence = [], now = new Date() }) => {
  const results = practices
    .filter((p) => p.skill)
    .map((p) => analysePractice(p, evidence))
    .sort((a, b) => b.practisedAt - a.practisedAt);

  // Latest practice per skill that still has no retest, once enough time has passed.
  const latestBySkill = new Map();
  for (const r of results) if (!latestBySkill.has(r.skill)) latestBySkill.set(r.skill, r);
  const retestDue = [...latestBySkill.values()]
    .filter((r) => r.outcome === "awaiting_retest")
    .map((r) => ({ ...r, daysSince: Math.floor((new Date(now) - r.practisedAt) / DAY_MS) }))
    .filter((r) => r.daysSince >= LOOP_RULES.retestAfterDays)
    .map((r) => ({
      skill: r.skill,
      name: r.name,
      practisedAt: r.practisedAt,
      daysSince: r.daysSince,
      practice: { mode: "skill_practice", skill: r.skill, topic: r.name, difficulty: r.difficulty || "medium" },
    }));

  const notes = [];
  if (!results.length) notes.push("No practice sessions yet. Start one from your practice plan.");
  else if (!results.some((r) => r.delta !== null)) {
    notes.push(`A result appears after a retest: practise the same skill again at least ${LOOP_RULES.retestAfterDays} days later.`);
  }

  return {
    version: LEARNING_LOOP_VERSION,
    generatedAt: new Date(now),
    rules: { ...LOOP_RULES },
    summary: {
      all: summarize(results),
      fromPlan: summarize(results.filter((r) => r.fromPlan)),
      notFromPlan: summarize(results.filter((r) => !r.fromPlan)),
    },
    practices: results,
    retestDue,
    notes,
    caveat:
      "Changes are observations, not proof: weak scores often rise on a retest by chance (regression to the mean), and questions differ between sessions.",
  };
};

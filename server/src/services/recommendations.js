// Personalised practice recommendations (pure functions, no database, no AI).
//
// Input: the user's skill states (Phase 4 memory), evidence rows, goals and corrections.
// Output: a short ranked plan. Every item says WHY it is there, every skill left out
// says why it was left out, and the ranking is a simple, documented points formula:
//
//   priority = status base + 0.3 × (100 − level)
//            + focus-skill bonus + "needs practice" bonus + declining bonus
//            × 0.5 if the user says they are confident but the evidence disagrees

import { MEMORY_RULES, evidenceWeight } from "./skillMemory.js";
import { SKILLS, normalizeSkillKey } from "./skillTaxonomy.js";

export const RECOMMENDER_VERSION = "recommender-v1";

export const RECOMMENDER_RULES = Object.freeze({
  statusBase: Object.freeze({ weak: 100, developing: 60, insufficient_evidence: 40, strong: 10 }),
  gapWeight: 0.3,
  focusBonus: 25,
  needsPracticeBonus: 20,
  decliningBonus: 15,
  confidentFactor: 0.5,
  untestedPriority: 50, // a focus / "needs practice" skill with no evidence yet
  maintainAfterDays: 30, // a strong skill is only suggested again after this gap
  urgentWithinDays: 14,
  maxItems: 5,
  maxItemsUrgent: 3,
  maxConcepts: 3,
});

const DAY_MS = 24 * 60 * 60 * 1000;
const SKILL_NAMES = new Map(SKILLS.map((s) => [s.key, s.name]));
const nameOf = (skill) => SKILL_NAMES.get(skill) || skill;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Practice difficulty from the current level: start easier where the skill is weaker. */
export const difficultyForLevel = (level) => (level < 35 ? "easy" : level < 70 ? "medium" : "hard");

const difficultyForNewSkill = (experienceLevel) =>
  ["student", "fresher"].includes(experienceLevel) ? "easy" : "medium";

/** Most important missing concepts for a skill: frequency weighted by evidence weight. */
export const topMissingConcepts = (evidence, now = new Date(), limit = RECOMMENDER_RULES.maxConcepts) => {
  const concepts = new Map();
  for (const e of evidence) {
    const weight = evidenceWeight(e, now);
    for (const raw of e.missingConcepts || []) {
      const text = String(raw).trim();
      const key = text.toLowerCase().replace(/\s+/g, " ");
      if (!key) continue;
      const entry = concepts.get(key) || { text, weight: 0 };
      entry.weight += weight;
      concepts.set(key, entry);
    }
  }
  return [...concepts.values()]
    .sort((a, b) => b.weight - a.weight || a.text.localeCompare(b.text))
    .slice(0, limit)
    .map((c) => c.text);
};

export const daysUntil = (date, now = new Date()) => {
  if (!date) return null;
  const days = Math.ceil((new Date(date) - new Date(now)) / DAY_MS);
  return Number.isFinite(days) && days >= 0 ? days : null; // past dates are ignored
};

/** Scores one skill that has evidence. Returns { item } or { excluded }. */
const recommendForSkill = (state, { override, isFocus, evidence, now }) => {
  const R = RECOMMENDER_RULES;
  const { skill, status, level } = state;

  if (override?.status === "not_relevant") {
    return { excluded: { skill, name: nameOf(skill), reason: "You marked this skill as not relevant." } };
  }

  const reasons = [];
  let kind;
  if (status === "strong") {
    const daysSince = Math.floor((now - new Date(state.lastEvidenceAt)) / DAY_MS);
    if (daysSince < R.maintainAfterDays && override?.status !== "needs_practice") {
      return {
        excluded: {
          skill,
          name: nameOf(skill),
          reason: `Strong (${level}/100) and practised ${plural(daysSince, "day")} ago.`,
        },
      };
    }
    kind = "maintain";
    reasons.push(
      daysSince >= R.maintainAfterDays
        ? `Strong (${level}/100), but last practised ${plural(daysSince, "day")} ago; a short refresher keeps it fresh.`
        : `Strong (${level}/100).`
    );
  } else if (status === "weak") {
    kind = "fix_weakness";
    reasons.push(
      `Weak: ${level}/100 across ${plural(state.evidenceCount, "answer")} in ${plural(state.interviewCount, "interview")}.`
    );
  } else if (status === "developing") {
    kind = "build_up";
    reasons.push(`Developing: ${level}/100, ${MEMORY_RULES.strongAt - level} points below strong.`);
  } else {
    kind = "gather_evidence";
    reasons.push(
      `Not enough evidence yet (${plural(state.evidenceCount, "answer")}, ${level}/100 so far). One more session gives a reliable picture.`
    );
  }

  let priority = R.statusBase[status] + R.gapWeight * Math.max(0, 100 - level);
  if (state.trend === "declining") {
    priority += R.decliningBonus;
    reasons.push("Your latest interview scored lower than earlier ones.");
  } else if (state.trend === "improving") {
    reasons.push("Improving compared with earlier interviews; keep going.");
  }
  if (isFocus) {
    priority += R.focusBonus;
    reasons.push("It is one of your focus skills.");
  }
  if (override?.status === "needs_practice") {
    priority += R.needsPracticeBonus;
    reasons.push("You said you want more practice here.");
  }
  if (override?.status === "confident" && status !== "strong") {
    priority *= R.confidentFactor;
    reasons.push("You marked yourself confident, but the evidence does not show it yet; a retest will settle it.");
  }

  return {
    item: {
      skill,
      name: nameOf(skill),
      kind,
      priority: Math.round(priority),
      status,
      level,
      confidence: state.confidence,
      evidenceCount: state.evidenceCount,
      reasons,
      focusConcepts: topMissingConcepts(evidence, now),
      practice: { mode: "skill_practice", skill, topic: nameOf(skill), difficulty: difficultyForLevel(level) },
    },
  };
};

/**
 * @param {{skills: object[], goals?: object, overrides?: object[], evidence?: object[], now?: Date}} input
 */
export const buildRecommendations = ({ skills = [], goals = {}, overrides = [], evidence = [], now = new Date() }) => {
  const R = RECOMMENDER_RULES;
  const overrideBySkill = new Map(overrides.map((o) => [o.skill, o]));
  const focusSkills = new Set((goals.focusSkills || []).map(normalizeSkillKey).filter((s) => s !== "other"));
  const evidenceBySkill = new Map();
  for (const e of evidence) {
    const skill = normalizeSkillKey(e.skill);
    if (!evidenceBySkill.has(skill)) evidenceBySkill.set(skill, []);
    evidenceBySkill.get(skill).push(e);
  }

  const items = [];
  const excluded = [];
  const withEvidence = new Set();

  for (const state of skills) {
    withEvidence.add(state.skill);
    const result = recommendForSkill(state, {
      override: overrideBySkill.get(state.skill),
      isFocus: focusSkills.has(state.skill),
      evidence: evidenceBySkill.get(state.skill) || [],
      now,
    });
    if (result.item) items.push(result.item);
    else excluded.push(result.excluded);
  }

  // Skills the user cares about but has never been tested on.
  const untested = new Set([
    ...focusSkills,
    ...overrides.filter((o) => o.status === "needs_practice").map((o) => o.skill),
  ]);
  for (const skill of untested) {
    if (withEvidence.has(skill) || overrideBySkill.get(skill)?.status === "not_relevant") continue;
    const reasons = ["No interview has tested this skill yet."];
    let priority = R.untestedPriority;
    if (focusSkills.has(skill)) {
      priority += R.focusBonus;
      reasons.push("It is one of your focus skills.");
    }
    if (overrideBySkill.get(skill)?.status === "needs_practice") {
      priority += R.needsPracticeBonus;
      reasons.push("You said you want more practice here.");
    }
    items.push({
      skill,
      name: nameOf(skill),
      kind: "gather_evidence",
      priority,
      status: "untested",
      level: null,
      confidence: 0,
      evidenceCount: 0,
      reasons,
      focusConcepts: [],
      practice: { mode: "skill_practice", skill, topic: nameOf(skill), difficulty: difficultyForNewSkill(goals.experienceLevel) },
    });
  }

  items.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));

  const daysToInterview = daysUntil(goals.interviewDate, now);
  const urgent = daysToInterview !== null && daysToInterview <= R.urgentWithinDays;
  const limit = urgent ? R.maxItemsUrgent : R.maxItems;
  const notes = [];
  if (urgent) {
    notes.push(`Your interview is in ${plural(daysToInterview, "day")}, so the plan is limited to the top ${limit} items.`);
  }
  if (!items.length) {
    notes.push(
      skills.length
        ? "Nothing needs practice right now. Set focus skills or come back later."
        : "Complete an interview to get personalised recommendations."
    );
  }

  return {
    version: RECOMMENDER_VERSION,
    generatedAt: now,
    daysToInterview,
    items: items.slice(0, limit).map((item, index) => ({ rank: index + 1, ...item })),
    moreAvailable: Math.max(0, items.length - limit),
    excluded,
    notes,
  };
};

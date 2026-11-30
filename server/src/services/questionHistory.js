// Question history across a candidate's earlier interviews (reads existing records only).
//
// Before each interviewer turn, a few questions from the candidate's recent interviews in
// the same context are passed to the interviewer as reference data, so a new attempt
// explores different areas instead of repeating itself. It is not a blacklist: concepts
// the candidate answered weakly are marked, so a retest can check them again with a
// different question. No extra LLM call, no schema change, no stored copy.

import Interview from "../models/Interview.js";
import { escapeRegex } from "../utils/security.js";

export const QUESTION_HISTORY_RULES = Object.freeze({
  maxInterviews: 3, // most recent matching interviews
  maxSkillInterviews: 10, // skill practice: recent interviews containing that skill
  maxQuestions: 8, // questions passed to the interviewer
  maxQuestionChars: 160,
  weakScoreBelow: 50,
});

const WEAK_QUALITIES = new Set(["incorrect", "vague", "partial", "no_answer"]);

/**
 * MongoDB filter for "earlier interviews in the same context" for one candidate.
 *   resume                 → earlier resume interviews
 *   skill_practice (skill) → earlier interviews on that skill (practice or same-named topic)
 *   standard / quick       → earlier non-resume interviews on the same topic (case-insensitive)
 */
export const buildHistoryFilter = ({ user, mode, topic, skill, excludeId }) => {
  const base = { user, "questions.0": { $exists: true } };
  if (excludeId) base._id = { $ne: excludeId };
  if (mode === "resume") return { ...base, mode: "resume" };

  const sameTopic = { topic: new RegExp(`^${escapeRegex(String(topic || "").trim())}$`, "i") };
  // Skill practice: also any interview (standard, quick or resume) with a graded question on this skill.
  if (mode === "skill_practice" && skill) return { ...base, $or: [{ skill }, sameTopic, { "questions.evaluation.skill": skill }] };
  return { ...base, mode: { $ne: "resume" }, ...sameTopic };
};

const normalize = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Picks a compact list from earlier interviews (newest first): weakly answered questions
 * first, then the most recent others; duplicates removed; each question shortened.
 * @returns {{question: string, weak: boolean}[]}
 */
export const selectHistoryQuestions = (interviews = [], rules = QUESTION_HISTORY_RULES, { skill = "", topic = "" } = {}) => {
  const sameTopic = (t) => Boolean(topic) && String(t || "").trim().toLowerCase() === topic.trim().toLowerCase();
  const seen = new Set();
  const items = [];
  for (const interview of interviews) {
    for (const q of interview.questions || []) {
      // For skill practice, only questions about that skill: graded with that skill, or from an
      // interview on it (a practice session, or an interview whose topic is the skill's name).
      if (skill && q.evaluation?.skill !== skill && interview.skill !== skill && !sameTopic(interview.topic)) continue;
      const text = String(q?.question || "").replace(/\s+/g, " ").trim();
      const key = normalize(text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const evaluation = q.evaluation || {};
      const weak =
        WEAK_QUALITIES.has(evaluation.quality) ||
        (typeof evaluation.score === "number" && evaluation.score < rules.weakScoreBelow);
      items.push({
        question: text.length > rules.maxQuestionChars ? `${text.slice(0, rules.maxQuestionChars - 1).trimEnd()}…` : text,
        weak,
        score: typeof evaluation.score === "number" ? evaluation.score : null,
      });
    }
  }
  // Weakest first (actual score), then the most recent others.
  const weak = items.filter((i) => i.weak).sort((a, b) => (a.score ?? 100) - (b.score ?? 100));
  const others = items.filter((i) => !i.weak);
  return [...weak, ...others].slice(0, rules.maxQuestions).map(({ question, weak: isWeak }) => ({ question, weak: isWeak }));
};

/** Recent questions for the interviewer briefing. Never throws: history is optional. */
export const loadQuestionHistory = async (context) => {
  try {
    const skillPractice = context.mode === "skill_practice" && context.skill;
    const interviews = await Interview.find(buildHistoryFilter(context))
      .sort({ createdAt: -1 })
      // Skill practice looks further back: weak answers on the skill can sit in older interviews.
      .limit(skillPractice ? QUESTION_HISTORY_RULES.maxSkillInterviews : QUESTION_HISTORY_RULES.maxInterviews)
      .select("skill topic questions.question questions.evaluation.quality questions.evaluation.score questions.evaluation.skill")
      .lean();
    return selectHistoryQuestions(interviews, QUESTION_HISTORY_RULES, {
      skill: skillPractice ? context.skill : "",
      topic: skillPractice ? context.topic : "",
    });
  } catch (err) {
    console.warn("Could not load question history:", err.message);
    return [];
  }
};

// ── Repeat detection ──
// Deterministic, string-based: catches exact repeats and obvious rewordings of an earlier
// question (same specific terms, different filler). It is NOT semantic similarity: a
// question that asks the same thing in genuinely different words will not be caught, and
// two questions sharing only a few technical keywords are deliberately allowed.

const FILLER_WORDS = new Set(
  `a an the and or but to of in on for with at by as from into about after before when if then than that this these those
   it its is are was were be been being do does did done how what why which who whom whose where would could can should will
   you your yours we our they their there here so now let lets let's okay ok right actually just also really
   ensure maintain coordinate keep handle handled make made design designed implement implemented use used using stay
   either side part one both any each other some such way ways able need needed get gets got put set approach
   talk discuss look shift move moving moved switch switching turning regarding talking mean describe explain
   tell walk me through give example examples situation case cases`.split(/\s+/)
);
const DUPLICATE_RULES = Object.freeze({ minSharedTerms: 4, minOverlap: 0.8 });

/** Key terms of a question: lowercased, filler removed, word endings trimmed (4-letter stems). */
export const questionTerms = (question) => {
  const lastSentence = String(question || "").split(/(?<=[.!?])\s+/).filter(Boolean).at(-1) || "";
  // Ignore a leading transition clause ("Switching to payments, …").
  const body = lastSentence.replace(/^[^,?]{0,40}\b(?:to|with|on|about|regarding)\b[^,?]{0,30},\s*/i, "");
  return new Set(
    body
      .toLowerCase()
      .replace(/[’']/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w && w.length >= 3 && !FILLER_WORDS.has(w))
      .map((w) => (w.length > 4 ? w.slice(0, 4) : w))
  );
};

/**
 * The earlier question this one obviously repeats, or "" if none.
 * Repeat = identical after normalising, or at least 4 shared key terms covering at least
 * 80% of the shorter question's key terms.
 */
export const findNearDuplicate = (question, previousQuestions = []) => {
  const target = normalize(question);
  const terms = questionTerms(question);
  for (const previous of previousQuestions) {
    if (!previous) continue;
    if (normalize(previous) === target) return previous;
    const other = questionTerms(previous);
    const shared = [...terms].filter((t) => other.has(t)).length;
    const smaller = Math.min(terms.size, other.size);
    if (shared >= DUPLICATE_RULES.minSharedTerms && smaller > 0 && shared / smaller >= DUPLICATE_RULES.minOverlap) return previous;
  }
  return "";
};

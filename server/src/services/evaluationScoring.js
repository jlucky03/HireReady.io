// Deterministic evaluation rules (pure functions, no AI or database).
//
// The LLM judges each answer with a 0–4 rubric and cites evidence quotes.
// Everything below — validation, evidence checks, scores — is decided here,
// so the same AI output always produces the same score.

import { z } from "zod";
import { normalizeSkillKey } from "./skillTaxonomy.js";

export const SCORING_VERSION = "scoring-v1";

export const RUBRIC_DIMENSIONS = ["correctness", "understanding", "completeness", "reasoning", "practical"];
const RUBRIC_MAX = 4; // coarse levels on purpose: 0 none, 1 weak, 2 partial, 3 good, 4 excellent

export const QUALITY_LEVELS = ["strong", "adequate", "partial", "vague", "incorrect", "no_answer"];

// A real answer with no verifiable evidence cannot score above this.
export const NO_EVIDENCE_SCORE_CAP = 50;

const MAX_LIST_ITEMS = 5;
const MAX_ITEM_CHARS = 200;
const MAX_TEXT_CHARS = 600;
const MIN_QUOTE_WORDS = 3;

// ── Answer heuristics (unchanged from the previous evaluator) ──
const words = (text) =>
  String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

export const isMeaningfulAnswer = (answer) => {
  const text = String(answer || "").trim();
  const tokens = words(text);
  return text.length >= 25 && tokens.length >= 5 && new Set(tokens).size >= 4;
};

// ── Evidence quotes ──
// Lower-case, drop punctuation and collapse spaces, so small formatting
// differences (e.g. speech-to-text punctuation) do not reject a real quote.
export const normalizeForQuote = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Keeps only quotes that really appear in the answer. */
export const validateQuotes = (quotes, answer) => {
  const normalizedAnswer = ` ${normalizeForQuote(answer)} `;
  const valid = [];
  let dropped = 0;
  for (const quote of quotes) {
    const normalizedQuote = normalizeForQuote(quote);
    const longEnough = normalizedQuote.split(" ").filter(Boolean).length >= MIN_QUOTE_WORDS;
    if (longEnough && normalizedAnswer.includes(` ${normalizedQuote} `) && !valid.includes(quote)) {
      valid.push(String(quote).trim());
    } else {
      dropped += 1;
    }
  }
  return { valid, dropped };
};

// ── LLM output validation ──
const clampInt = (value, min, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

const textList = z
  .array(z.unknown())
  .catch([])
  .transform((items) =>
    items
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => item.trim().slice(0, MAX_ITEM_CHARS))
      .slice(0, MAX_LIST_ITEMS)
  );

const shortText = z
  .unknown()
  .transform((value) => (typeof value === "string" ? value.trim().slice(0, MAX_TEXT_CHARS) : ""));

const questionEvaluationSchema = z.object({
  index: z.coerce.number().int().min(0),
  skill: z.unknown().transform(normalizeSkillKey),
  quality: z.unknown().transform((value) => (QUALITY_LEVELS.includes(value) ? value : "partial")),
  rubric: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((rubric) =>
      Object.fromEntries(RUBRIC_DIMENSIONS.map((dim) => [dim, clampInt(rubric[dim], 0, RUBRIC_MAX)]))
    ),
  correctConcepts: textList,
  incorrectConcepts: textList,
  missingConcepts: textList,
  evidenceQuotes: textList,
  explanation: shortText,
  improvement: shortText,
  idealAnswer: shortText,
});

const evaluationOutputSchema = z.object({
  questions: z.array(questionEvaluationSchema),
  summary: shortText,
  strengths: textList,
  weaknesses: textList,
  suggestions: textList,
});

/**
 * Validates the raw LLM JSON. Values out of range are clamped and unknown skills
 * become "other", but a reply that does not cover every question is rejected.
 * @returns {{ ok: true, data } | { ok: false, reason: string }}
 */
export const parseEvaluationOutput = (raw, questionCount) => {
  let json;
  try {
    const text = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not valid JSON" };
  }

  const parsed = evaluationOutputSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "does not match the evaluation schema" };

  const byIndex = new Map(parsed.data.questions.map((q) => [q.index, q]));
  for (let i = 0; i < questionCount; i += 1) {
    if (!byIndex.has(i)) return { ok: false, reason: `missing evaluation for question ${i + 1}` };
  }

  return {
    ok: true,
    data: {
      ...parsed.data,
      questions: Array.from({ length: questionCount }, (_, i) => byIndex.get(i)),
    },
  };
};

// ── Scores ──
export const rubricToScore = (rubric) => {
  const total = RUBRIC_DIMENSIONS.reduce((sum, dim) => sum + (rubric[dim] || 0), 0);
  return Math.round((total / (RUBRIC_DIMENSIONS.length * RUBRIC_MAX)) * 100);
};

const zeroRubric = () => Object.fromEntries(RUBRIC_DIMENSIONS.map((dim) => [dim, 0]));

/**
 * Applies the server rules to one AI question evaluation.
 * @param {object} aiEvaluation  validated item from parseEvaluationOutput
 * @param {string} answer        the candidate's real answer
 */
export const finalizeQuestionEvaluation = (aiEvaluation, answer) => {
  if (!isMeaningfulAnswer(answer)) {
    return {
      ...aiEvaluation,
      quality: "no_answer",
      rubric: zeroRubric(),
      evidenceQuotes: [],
      droppedQuoteCount: aiEvaluation.evidenceQuotes.length,
      evidenceMissing: true,
      score: 0,
    };
  }

  const { valid, dropped } = validateQuotes(aiEvaluation.evidenceQuotes, answer);
  const evidenceMissing = valid.length === 0;
  const rubricScore = rubricToScore(aiEvaluation.rubric);
  const score = evidenceMissing ? Math.min(rubricScore, NO_EVIDENCE_SCORE_CAP) : rubricScore;

  return {
    ...aiEvaluation,
    // Without evidence, "strong"/"adequate" cannot be claimed.
    quality: evidenceMissing && ["strong", "adequate"].includes(aiEvaluation.quality) ? "partial" : aiEvaluation.quality,
    evidenceQuotes: valid,
    droppedQuoteCount: dropped,
    evidenceMissing,
    score,
  };
};

/** Final interview score and per-dimension averages, from the finalized question evaluations. */
export const aggregateScores = (questionEvaluations) => {
  if (!questionEvaluations.length) {
    return { score: 0, rubricAverages: Object.fromEntries(RUBRIC_DIMENSIONS.map((d) => [d, 0])) };
  }
  const score = Math.round(
    questionEvaluations.reduce((sum, q) => sum + q.score, 0) / questionEvaluations.length
  );
  const rubricAverages = Object.fromEntries(
    RUBRIC_DIMENSIONS.map((dim) => [
      dim,
      Math.round((questionEvaluations.reduce((sum, q) => sum + q.rubric[dim], 0) / questionEvaluations.length) * 10) / 10,
    ])
  );
  return { score, rubricAverages };
};

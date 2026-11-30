// Database side of preparation memory: record evidence, rebuild the profile.
// The rules themselves live in skillMemory.js (pure and unit-tested).

import Interview from "../models/Interview.js";
import PrepProfile from "../models/PrepProfile.js";
import SkillEvidence from "../models/SkillEvidence.js";
import { MEMORY_RULES, MEMORY_VERSION, buildEvidenceRows, buildSkillProfile } from "./skillMemory.js";
import { buildRecommendations } from "./recommendations.js";
import { buildLearningLoop } from "./learningLoop.js";

/** Upserts one evidence row per evaluated question (idempotent). Returns the row count. */
export const recordSkillEvidence = async (interview) => {
  const rows = buildEvidenceRows(interview);
  if (!rows.length) return 0;
  await SkillEvidence.bulkWrite(
    rows.map((row) => ({
      updateOne: {
        filter: { interview: row.interview, questionIndex: row.questionIndex },
        update: { $set: row },
        upsert: true,
      },
    }))
  );
  return rows.length;
};

const upsertProfile = async (userId, update) => {
  const run = () =>
    PrepProfile.findOneAndUpdate({ user: userId }, update, { upsert: true, new: true, setDefaultsOnInsert: true });
  try {
    return await run();
  } catch (err) {
    // Two first-time upserts can race on the unique user index; the second one retries as an update.
    if (err.code === 11000) return run();
    throw err;
  }
};

export const getOrCreateProfile = (userId) => upsertProfile(userId, { $setOnInsert: { user: userId } });

/** Recomputes the skill states from evidence (recency changes them even without new interviews). */
export const rebuildSkillProfile = async (userId, now = new Date()) => {
  const evidence = await SkillEvidence.find({ user: userId })
    .sort({ occurredAt: -1 })
    .limit(MEMORY_RULES.maxEvidenceRows)
    .lean();
  const skills = buildSkillProfile(evidence, now);
  return upsertProfile(userId, { $set: { skills, memoryVersion: MEMORY_VERSION, computedAt: now } });
};

/** Called after every successful evaluation. Never throws: memory must not break grading. */
export const updateMemoryAfterEvaluation = async (interview) => {
  try {
    await recordSkillEvidence(interview);
    await rebuildSkillProfile(interview.user);
  } catch (err) {
    console.error(`Preparation memory update failed for interview ${interview._id}:`, err.message);
  }
};

/** Full rebuild from the user's completed interviews: evidence first, then the profile. */
export const rebuildMemoryFromInterviews = async (userId) => {
  const interviews = await Interview.find({
    user: userId,
    status: "completed",
    "questions.evaluation": { $exists: true },
  })
    .select("user topic difficulty createdAt evaluationVersion scoringVersion questions")
    .lean();

  await SkillEvidence.deleteMany({ user: userId });
  let evidenceCount = 0;
  for (const interview of interviews) evidenceCount += await recordSkillEvidence(interview);
  const profile = await rebuildSkillProfile(userId);
  return { interviewCount: interviews.length, evidenceCount, profile };
};

const loadEvidence = (userId, select) =>
  SkillEvidence.find({ user: userId })
    .select(select)
    .sort({ occurredAt: -1 })
    .limit(MEMORY_RULES.maxEvidenceRows)
    .lean();

/** The user's current practice plan (same result as GET /api/prep/recommendations). */
export const computeRecommendationsForUser = async (userId, now = new Date()) => {
  const profile = await rebuildSkillProfile(userId, now);
  const evidence = await loadEvidence(userId, "skill interview difficulty quality evidenceMissing missingConcepts occurredAt");
  return buildRecommendations({
    skills: profile.skills.map((s) => (typeof s.toObject === "function" ? s.toObject() : s)),
    goals: profile.goals,
    overrides: profile.overrides,
    evidence,
    now,
  });
};

/**
 * Snapshot taken when a skill-practice interview starts: was this skill in the plan,
 * and at which rank/kind? Plans change over time, so this is stored, not recomputed.
 * Never blocks starting an interview.
 */
export const snapshotPracticeLink = async (userId, skill, now = new Date()) => {
  try {
    const plan = await computeRecommendationsForUser(userId, now);
    const item = plan.items.find((i) => i.skill === skill);
    return {
      fromPlan: Boolean(item),
      rank: item?.rank ?? null,
      kind: item?.kind ?? "",
      priority: item?.priority ?? null,
      planStatus: item?.status ?? "",
      planLevel: item?.level ?? null,
      recommenderVersion: plan.version,
      linkedAt: now,
    };
  } catch (err) {
    console.warn("Could not snapshot the practice plan for this interview:", err.message);
    return undefined;
  }
};

/** "Did practice help?" for one user (recomputed from interviews and evidence). */
export const computeLearningLoopForUser = async (userId, now = new Date()) => {
  const practices = await Interview.find({ user: userId, mode: "skill_practice", status: "completed" })
    .select("skill difficulty createdAt practiceLink")
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  const evidence = await loadEvidence(userId, "skill interview score occurredAt");
  return buildLearningLoop({ practices, evidence, now });
};

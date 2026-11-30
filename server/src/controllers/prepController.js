// Preparation memory API. Every route works only on the signed-in user's own data.

import PrepProfile from "../models/PrepProfile.js";
import SkillEvidence from "../models/SkillEvidence.js";
import {
  computeLearningLoopForUser,
  computeRecommendationsForUser,
  getOrCreateProfile,
  rebuildMemoryFromInterviews,
  rebuildSkillProfile,
} from "../services/prepMemory.js";
import { MEMORY_RULES, computeSkillState, evidenceWeight } from "../services/skillMemory.js";
import { SKILLS } from "../services/skillTaxonomy.js";

const SKILL_INFO = new Map(SKILLS.map((s) => [s.key, s]));
const EVIDENCE_LIST_LIMIT = 50;
// Skills a user can pick as focus skills or correct ("other" is not a real skill).
const SKILL_CATALOG = SKILLS.filter((s) => s.key !== "other").map(({ key, name, category }) => ({ key, name, category }));

const publicRules = () => ({
  minEvidence: MEMORY_RULES.minEvidence,
  minConfidence: MEMORY_RULES.minConfidence,
  strongAt: MEMORY_RULES.strongAt,
  weakBelow: MEMORY_RULES.weakBelow,
  recencyHalfLifeDays: MEMORY_RULES.recencyHalfLifeDays,
});

const serializeOverride = (o) => (o ? { status: o.status, note: o.note, updatedAt: o.updatedAt } : null);

const serializeProfile = (profile) => {
  const overrides = new Map(profile.overrides.map((o) => [o.skill, o]));
  return {
    goals: {
      targetRole: profile.goals.targetRole,
      targetCompanies: profile.goals.targetCompanies,
      interviewDate: profile.goals.interviewDate,
      experienceLevel: profile.goals.experienceLevel,
      focusSkills: profile.goals.focusSkills,
    },
    // Evidence-based states. A user override is shown next to them; it never changes them.
    skills: profile.skills.map((s) => ({
      skill: s.skill,
      name: SKILL_INFO.get(s.skill)?.name || s.skill,
      category: SKILL_INFO.get(s.skill)?.category || "other",
      status: s.status,
      level: s.level,
      confidence: s.confidence,
      evidenceCount: s.evidenceCount,
      interviewCount: s.interviewCount,
      lastEvidenceAt: s.lastEvidenceAt,
      trend: s.trend,
      userOverride: serializeOverride(overrides.get(s.skill)),
    })),
    // Overrides for skills without evidence yet are still visible.
    overrides: profile.overrides.map((o) => ({ skill: o.skill, ...serializeOverride(o) })),
    rules: publicRules(),
    skillCatalog: SKILL_CATALOG,
    memoryVersion: profile.memoryVersion,
    computedAt: profile.computedAt,
  };
};

// GET /api/prep/profile — recomputed on read so recency is always current.
export const getPrepProfile = async (req, res, next) => {
  try {
    const profile = await rebuildSkillProfile(req.user._id);
    res.json(serializeProfile(profile));
  } catch (err) {
    next(err);
  }
};

// PUT /api/prep/profile/goals — partial update of the user's preparation goals.
export const updatePrepGoals = async (req, res, next) => {
  try {
    const body = req.validated.body;
    const set = {};
    if (body.targetRole !== undefined) set["goals.targetRole"] = body.targetRole;
    if (body.targetCompanies !== undefined) set["goals.targetCompanies"] = [...new Set(body.targetCompanies)];
    if (body.interviewDate !== undefined) set["goals.interviewDate"] = body.interviewDate ? new Date(body.interviewDate) : null;
    if (body.experienceLevel !== undefined) set["goals.experienceLevel"] = body.experienceLevel;
    if (body.focusSkills !== undefined) set["goals.focusSkills"] = [...new Set(body.focusSkills)];

    await getOrCreateProfile(req.user._id);
    if (Object.keys(set).length) {
      await PrepProfile.updateOne({ user: req.user._id }, { $set: set }, { runValidators: true });
    }
    const profile = await rebuildSkillProfile(req.user._id);
    res.json(serializeProfile(profile));
  } catch (err) {
    next(err);
  }
};

// PUT /api/prep/skills/:skill/override — "I'm confident in this", "I need practice", "not relevant".
export const setSkillOverride = async (req, res, next) => {
  try {
    const { skill } = req.validated.params;
    const { status, note = "" } = req.validated.body;
    const profile = await getOrCreateProfile(req.user._id);
    profile.overrides = profile.overrides.filter((o) => o.skill !== skill);
    profile.overrides.push({ skill, status, note, updatedAt: new Date() });
    await profile.save();
    res.json(serializeProfile(await rebuildSkillProfile(req.user._id)));
  } catch (err) {
    next(err);
  }
};

// DELETE /api/prep/skills/:skill/override
export const clearSkillOverride = async (req, res, next) => {
  try {
    const { skill } = req.validated.params;
    const profile = await getOrCreateProfile(req.user._id);
    profile.overrides = profile.overrides.filter((o) => o.skill !== skill);
    await profile.save();
    res.json(serializeProfile(await rebuildSkillProfile(req.user._id)));
  } catch (err) {
    next(err);
  }
};

// GET /api/prep/skills/:skill/evidence — "why does the system think this?"
export const getSkillEvidence = async (req, res, next) => {
  try {
    const { skill } = req.validated.params;
    const now = new Date();
    const rows = await SkillEvidence.find({ user: req.user._id, skill })
      .sort({ occurredAt: -1 })
      .limit(MEMORY_RULES.maxEvidenceRows)
      .lean();
    const state = rows.length ? computeSkillState(skill, rows, now) : null;
    res.json({
      skill,
      name: SKILL_INFO.get(skill)?.name || skill,
      state,
      rules: publicRules(),
      evidence: rows.slice(0, EVIDENCE_LIST_LIMIT).map((e) => ({
        interviewId: e.interview,
        questionIndex: e.questionIndex,
        topic: e.topic,
        difficulty: e.difficulty,
        score: e.score,
        quality: e.quality,
        evidenceMissing: e.evidenceMissing,
        missingConcepts: e.missingConcepts,
        occurredAt: e.occurredAt,
        weight: Math.round(evidenceWeight(e, now) * 100) / 100,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/prep/rebuild — rebuild evidence and profile from the user's completed interviews.
export const rebuildPrepMemory = async (req, res, next) => {
  try {
    const { interviewCount, evidenceCount, profile } = await rebuildMemoryFromInterviews(req.user._id);
    res.json({ interviewCount, evidenceCount, profile: serializeProfile(profile) });
  } catch (err) {
    next(err);
  }
};

// GET /api/prep/recommendations — ranked practice plan with a reason for every item.
export const getRecommendations = async (req, res, next) => {
  try {
    res.json(await computeRecommendationsForUser(req.user._id));
  } catch (err) {
    next(err);
  }
};

// GET /api/prep/learning-loop — did practice help? (baseline → practice → retest)
export const getLearningLoop = async (req, res, next) => {
  try {
    res.json(await computeLearningLoopForUser(req.user._id));
  } catch (err) {
    next(err);
  }
};

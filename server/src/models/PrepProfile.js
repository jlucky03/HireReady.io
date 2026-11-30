import mongoose from "mongoose";

export const EXPERIENCE_LEVELS = ["", "student", "fresher", "junior", "mid", "senior"];
export const OVERRIDE_STATUSES = ["confident", "needs_practice", "not_relevant"];

// Computed skill state (cache of skillMemory.buildSkillProfile; rebuilt from SkillEvidence).
const skillStateSchema = new mongoose.Schema(
  {
    skill: { type: String, required: true },
    status: { type: String, enum: ["weak", "developing", "strong", "insufficient_evidence"] },
    level: { type: Number, min: 0, max: 100 },
    confidence: { type: Number, min: 0, max: 1 },
    evidenceCount: { type: Number, default: 0 },
    interviewCount: { type: Number, default: 0 },
    lastEvidenceAt: { type: Date },
    trend: { type: String, enum: ["improving", "stable", "declining", null], default: null },
  },
  { _id: false }
);

// The user's own statement about a skill. Stored beside the evidence, never instead of it.
const overrideSchema = new mongoose.Schema(
  {
    skill: { type: String, required: true },
    status: { type: String, enum: OVERRIDE_STATUSES, required: true },
    note: { type: String, default: "", maxlength: 200 },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const prepProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    goals: {
      targetRole: { type: String, default: "", maxlength: 100 },
      targetCompanies: { type: [String], default: [] },
      interviewDate: { type: Date, default: null },
      experienceLevel: { type: String, enum: EXPERIENCE_LEVELS, default: "" },
      focusSkills: { type: [String], default: [] },
    },
    skills: { type: [skillStateSchema], default: [] },
    overrides: { type: [overrideSchema], default: [] },
    memoryVersion: { type: String, default: "" },
    computedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model("PrepProfile", prepProfileSchema);

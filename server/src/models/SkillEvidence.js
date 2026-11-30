import mongoose from "mongoose";

// One evaluated answer = one piece of skill evidence (built from questions[].evaluation).
// The source of truth for preparation memory: the profile can always be rebuilt from these.
const skillEvidenceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    interview: { type: mongoose.Schema.Types.ObjectId, ref: "Interview", required: true },
    questionIndex: { type: Number, required: true, min: 0 },
    skill: { type: String, required: true },
    topic: { type: String, default: "" },
    difficulty: { type: String, default: "medium" },
    score: { type: Number, required: true, min: 0, max: 100 },
    quality: { type: String, default: "" },
    evidenceMissing: { type: Boolean, default: false },
    missingConcepts: { type: [String], default: [] }, // input for recommendations (Phase 5)
    evaluationVersion: { type: String, default: "" },
    scoringVersion: { type: String, default: "" },
    occurredAt: { type: Date, required: true }, // when the interview took place
  },
  { timestamps: true }
);

// One row per answered question: re-processing an interview updates, never duplicates.
skillEvidenceSchema.index({ interview: 1, questionIndex: 1 }, { unique: true });
skillEvidenceSchema.index({ user: 1, skill: 1, occurredAt: -1 });
skillEvidenceSchema.index({ user: 1, occurredAt: -1 });

export default mongoose.model("SkillEvidence", skillEvidenceSchema);

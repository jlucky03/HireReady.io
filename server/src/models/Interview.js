import mongoose from "mongoose";

// ── Evidence-based evaluation of one answer (evaluation-v2; absent on older interviews) ──
const rubricSchema = new mongoose.Schema(
  {
    correctness: { type: Number, min: 0, max: 4 },
    understanding: { type: Number, min: 0, max: 4 },
    completeness: { type: Number, min: 0, max: 4 },
    reasoning: { type: Number, min: 0, max: 4 },
    practical: { type: Number, min: 0, max: 4 },
  },
  { _id: false }
);

const questionEvaluationSchema = new mongoose.Schema(
  {
    skill: { type: String, default: "other" },
    difficulty: { type: String, default: "" },
    quality: {
      type: String,
      enum: ["strong", "adequate", "partial", "vague", "incorrect", "no_answer"],
    },
    score: { type: Number, min: 0, max: 100 }, // computed by the server from the rubric
    rubric: { type: rubricSchema },
    correctConcepts: { type: [String], default: [] },
    incorrectConcepts: { type: [String], default: [] },
    missingConcepts: { type: [String], default: [] },
    evidenceQuotes: { type: [String], default: [] }, // verified to appear in the answer
    droppedQuoteCount: { type: Number, default: 0 }, // quotes rejected because they were not in the answer
    evidenceMissing: { type: Boolean, default: false },
    explanation: { type: String, default: "" },
    improvement: { type: String, default: "" },
  },
  { _id: false }
);

// ── Adaptive engine: why each question was asked (absent on older interviews) ──
const adaptiveDecisionSchema = new mongoose.Schema(
  {
    questionIndex: { type: Number, required: true },
    action: {
      type: String,
      enum: ["opening", "simplify", "switch_area", "probe", "broaden", "deepen", "target_gap"],
      required: true,
    },
    signal: { type: String, default: null }, // how the previous answer looked
    answerWords: { type: Number, default: 0 },
    targetConcept: { type: String, default: "" },
    reason: { type: String, default: "" },
    usedFallback: { type: Boolean, default: false }, // the AI reply was unusable; a safe question was used
    engineVersion: { type: String, default: "" },
  },
  { _id: false }
);

// ── Sub-schema for each interview question/answer pair ──
const questionSchema = new mongoose.Schema({
  question: { type: String, required: true },
  answer: { type: String, default: "" },
  idealAnswer: { type: String, default: "" },
  feedback: { type: String, default: "" },
  evaluation: { type: questionEvaluationSchema, default: undefined },
});

// ── Main interview session schema ──
const interviewSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    topic: { type: String, required: true },
    difficulty: {
      type: String,
      required: true,
      enum: ["easy", "medium", "hard"],
    },
    // ── Interviewer context (optional; older documents fall back to defaults) ──
    mode: { type: String, enum: ["standard", "quick", "skill_practice", "resume"], default: "standard" },
    skill: { type: String, default: "" }, // skill key for skill_practice interviews
    company: { type: String, default: "", maxlength: 100 },
    resumeContext: { type: String, default: "" }, // bounded in interviewerPrompt.js
    trendContext: { type: String, default: "" }, // bounded in interviewerPrompt.js
    // Snapshot of skill memory used by the adaptive engine (so decisions are reproducible).
    adaptiveContext: {
      type: new mongoose.Schema(
        { skill: String, targetConcepts: { type: [String], default: [] }, source: String },
        { _id: false }
      ),
      default: undefined,
    },
    adaptiveDecisions: { type: [adaptiveDecisionSchema], default: [] },
    // Learning loop: the practice-plan item this skill-practice interview followed (snapshot at start).
    practiceLink: {
      type: new mongoose.Schema(
        {
          fromPlan: Boolean,
          rank: Number,
          kind: String,
          priority: Number,
          planStatus: String,
          planLevel: Number,
          recommenderVersion: String,
          linkedAt: Date,
        },
        { _id: false }
      ),
      default: undefined,
    },
    questions: { type: [questionSchema], default: [] },
    currentStep: { type: Number, default: 1 },
    totalQuestions: { type: Number, default: 5 },
    isFinished: { type: Boolean, default: false },
    status: {
      type: String,
      // "active" and "abandoned" are legacy values kept so older documents stay valid.
      enum: ["in_progress", "paused", "evaluating", "completed", "failed", "active", "abandoned"],
      default: "in_progress",
    },
    score: { type: Number, default: null },
    overallFeedback: { type: String, default: "" },
    strengths: { type: [String], default: [] },
    weaknesses: { type: [String], default: [] },
    suggestions: { type: [String], default: [] },
    // Which evaluator/scoring rules produced the report (empty = older, single-score report).
    evaluationVersion: { type: String, default: "" },
    scoringVersion: { type: String, default: "" },
    rubricAverages: { type: rubricSchema, default: undefined },
  },
  { timestamps: true }
);

// Compound indexes for efficient user-scoped queries
interviewSchema.index({ user: 1, createdAt: -1 });
interviewSchema.index({ user: 1, status: 1 });
interviewSchema.index({ user: 1, topic: 1 });
interviewSchema.index({ user: 1, status: 1, createdAt: -1 });

export default mongoose.model("Interview", interviewSchema);
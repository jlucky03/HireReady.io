import mongoose from "mongoose";

// ── Sub-schema for each interview question/answer pair ──
const questionSchema = new mongoose.Schema({
  question: { type: String, required: true },
  answer: { type: String, default: "" },
  idealAnswer: { type: String, default: "" },
  feedback: { type: String, default: "" },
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
    questions: { type: [questionSchema], default: [] },
    currentStep: { type: Number, default: 1 },
    totalQuestions: { type: Number, default: 5 },
    isFinished: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["in_progress", "active", "evaluating", "completed", "failed"],
      default: "in_progress",
    },
    score: { type: Number, default: null },
    overallFeedback: { type: String, default: "" },
    strengths: { type: [String], default: [] },
    weaknesses: { type: [String], default: [] },
    suggestions: { type: [String], default: [] },
  },
  { timestamps: true }
);

// Compound indexes for efficient user-scoped queries
interviewSchema.index({ user: 1, createdAt: -1 });
interviewSchema.index({ user: 1, status: 1 });
interviewSchema.index({ user: 1, topic: 1 });
interviewSchema.index({ user: 1, status: 1, createdAt: -1 });

export default mongoose.model("Interview", interviewSchema);
import mongoose from "mongoose";

// One row per AI request: metadata only. Prompts, answers and resume text are
// never stored here. Rows expire automatically after AI_LOG_RETENTION_DAYS (default 90).
const RETENTION_DAYS = Number(process.env.AI_LOG_RETENTION_DAYS) || 90;

const aiCallLogSchema = new mongoose.Schema(
  {
    provider: { type: String, default: "groq" },
    model: { type: String, required: true },
    feature: { type: String, required: true }, // e.g. "interviewer.follow_up", "evaluation", "ats"
    promptVersion: { type: String, default: "" },

    status: { type: String, enum: ["success", "timeout", "error"], required: true },
    errorType: { type: String, default: "" }, // timeout | rate_limited | server_error | client_error | network_error | config_error
    httpStatus: { type: Number, default: null },
    errorMessage: { type: String, default: "" }, // short, truncated
    // What the caller did with the result: ok, fallback (safe default used), invalid_output (unusable reply)
    outcome: { type: String, enum: ["ok", "fallback", "invalid_output"], default: "ok" },

    attempts: { type: Number, default: 1 },
    latencyMs: { type: Number, required: true },

    promptTokens: { type: Number, default: null },
    completionTokens: { type: Number, default: null },
    totalTokens: { type: Number, default: null },

    interviewId: { type: mongoose.Schema.Types.ObjectId, ref: "Interview", default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

aiCallLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });
aiCallLogSchema.index({ feature: 1, createdAt: -1 });
aiCallLogSchema.index({ interviewId: 1 });

export default mongoose.model("AiCallLog", aiCallLogSchema);

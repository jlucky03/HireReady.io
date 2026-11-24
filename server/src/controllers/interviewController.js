import Groq from "groq-sdk";
import Interview from "../models/Interview.js";
import { publishEvaluationJob } from "../config/rabbitmq.js";
import { evaluateInterview } from "../services/evaluateInterview.js";
import { fetchInterviewTrends } from "../services/interviewTrendService.js";

// ── Model configuration (env-overridable) ──
const LLM_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const LLM_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 25000;

// ── Lazy-initialised Groq client singleton ──
let groqInstance = null;
const getGroqClient = () => {
  if (!groqInstance) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error(
        "CRITICAL CONFIGURATION ERROR: GROQ_API_KEY is missing from process.env."
      );
    }
    groqInstance = new Groq({ apiKey });
  }
  return groqInstance;
};

// Voice-only interview prompt rules (shared across question generation calls)
const VOICE_ONLY_RULES = `CRITICAL INTERVIEW ROOM RULES:
1. Do NOT ask the candidate to write, implement, type, or generate code snippets.
2. Do NOT provide boilerplate code or ask questions with code syntax details.
3. The question must be 100% verbal-friendly. Ask about architectural tradeoffs, framework concepts, debugging approaches, state management strategies, or database design.
4. Keep the question completely concise, clear, and exactly ONE sentence long so the text-to-speech assistant can read it fluidly. No conversational intro text.`;

// ────────────────────────────────────────────────────────────────────────────
// START VOICE SESSION — Initialises a 5-question interview & returns Q1
// POST /api/interviews/start
// ────────────────────────────────────────────────────────────────────────────
export const startVoiceSession = async (req, res) => {
  try {
    const { topic, difficulty, company, useTrends } = req.body;
    const userId = req.user?._id;

    // Credit gate — starting a session costs 3 credits
    if (req.user.credits < 3) {
      return res.status(402).json({
        message:
          "Not enough credits. Starting an interview requires 3 credits.",
      });
    }

    if (!topic || !difficulty) {
      return res.status(400).json({
        message: "Missing parameters. Please provide topic and difficulty.",
      });
    }

    // ── Optional: fetch recent interview trend context ──
    let trendBlock = "";
    if (useTrends) {
      const isResume = topic.startsWith("RESUME_DATA_STREAM:");
      const trends = await fetchInterviewTrends({
        role: isResume ? "software engineer" : topic,
        company: company || undefined,
        mode: isResume ? "resume" : "standard",
        difficulty,
      });

      if (trends.length > 0) {
        const formatted = trends
          .map((t, i) => `${i + 1}. [${t.source}] ${t.title}\n   ${t.snippet}`)
          .join("\n");
        trendBlock = `\n\nRecent Interview Trend Context (use as thematic inspiration ONLY — do NOT copy questions verbatim, do NOT fabricate company-specific claims, generate an ORIGINAL question informed by recurring themes below):\n---\n${formatted}\n---`;
      }
    }

    // Build prompt depending on whether this is a resume-based or topic-based interview
    let prompt = "";

    if (topic.startsWith("RESUME_DATA_STREAM:")) {
      const resumeText = topic.replace("RESUME_DATA_STREAM:", "").trim();
      prompt = `You are an elite corporate technical interviewer running a live voice screening session.
Based on the candidate's extracted resume data below, generate the FIRST targeted conceptual, architectural, or stack-specific interview question.
${VOICE_ONLY_RULES}

Candidate Resume Data:
---
${resumeText}
---
Seniority Level Context: ${difficulty}${trendBlock}`;
    } else {
      prompt = `You are an elite corporate technical interviewer running a live voice screening session.
Generate the FIRST technical framework, design, or conceptual question challenging the candidate's depth in: "${topic}".
${VOICE_ONLY_RULES}
Seniority Level Context: ${difficulty}${trendBlock}`;
    }

    const groq = getGroqClient();

    let chatCompletion;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

      chatCompletion = await groq.chat.completions.create(
        {
          messages: [{ role: "system", content: prompt }],
          model: LLM_MODEL,
        },
        { signal: controller.signal }
      );

      clearTimeout(timeout);
    } catch (llmErr) {
      console.error("startVoiceSession LLM error:", llmErr.message);
      const statusCode = llmErr.status || 502;
      return res.status(statusCode).json({
        status: "fail",
        message:
          statusCode === 404
            ? `LLM model "${LLM_MODEL}" is unavailable. Contact support or update GROQ_MODEL env.`
            : "AI service is temporarily unavailable. Please try again shortly.",
      });
    }

    const initialQuestion =
      chatCompletion.choices[0].message.content.trim();

    // Create interview document with first question pre-loaded
    const newInterview = await Interview.create({
      user: userId,
      topic: topic.startsWith("RESUME_DATA_STREAM:")
        ? "Personal Resume Screen"
        : topic,
      difficulty: difficulty.toLowerCase(),
      questions: [{ question: initialQuestion, answer: "" }],
      currentStep: 1,
      totalQuestions: 5,
      isFinished: false,
      status: "in_progress",
    });

    // Deduct credits ONLY after interview record is confirmed created
    try {
      req.user.credits -= 3;
      await req.user.save();
    } catch (creditErr) {
      // Rollback: delete the orphaned interview if credit deduction fails
      await Interview.findByIdAndDelete(newInterview._id).catch(() => {});
      console.error("Credit deduction failed after interview creation:", creditErr.message);
      return res.status(500).json({
        status: "fail",
        message: "Failed to process credits. Please try again.",
      });
    }

    return res.status(200).json({
      status: "success",
      sessionId: newInterview._id,
      interviewId: newInterview._id,
      currentQuestionIndex: 0,
      questionText: initialQuestion,
      question: initialQuestion,
      remainingCredits: req.user.credits,
    });
  } catch (err) {
    console.error("startVoiceSession error:", err.message);
    return res.status(500).json({
      message: err.message || "Unexpected voice session startup error.",
    });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// SUBMIT ANSWER — Saves candidate response, returns next Q or triggers eval
// POST /api/interviews/submit
// ────────────────────────────────────────────────────────────────────────────
export const submitAnswer = async (req, res) => {
  try {
    const { answer, interviewId } = req.body;

    if (!interviewId) {
      return res.status(400).json({
        message: "Missing active interview reference ID parameter.",
      });
    }

    const sessionDoc = await Interview.findOne({
      _id: interviewId,
      user: req.user?._id,
    });

    if (!sessionDoc) {
      return res.status(404).json({
        message: "Active interview record not found.",
      });
    }

    // Guard: prevent duplicate submissions on already-processing sessions
    if (sessionDoc.status === "evaluating") {
      return res.status(202).json({
        status: "evaluating",
        message: "Final evaluation is already being generated.",
        interviewId: sessionDoc._id,
      });
    }

    if (sessionDoc.status === "completed") {
      return res.status(200).json({
        status: "completed",
        message: "Interview is already completed.",
        interviewId: sessionDoc._id,
      });
    }

    if (sessionDoc.status === "failed") {
      return res.status(409).json({
        status: "failed",
        message:
          "This interview evaluation failed. Please start a new interview.",
        interviewId: sessionDoc._id,
      });
    }

    // Save the candidate's answer to the current question slot
    const activeIndex = sessionDoc.questions.length - 1;

    if (activeIndex < 0) {
      return res.status(400).json({
        message: "No active question found for this interview.",
      });
    }

    sessionDoc.questions[activeIndex].answer = answer || "";

    // ── FINAL QUESTION (Q5) — trigger evaluation pipeline ──
    if (sessionDoc.questions.length >= 5) {
      sessionDoc.isFinished = false;
      sessionDoc.status = "evaluating";
      sessionDoc.currentStep = 6;

      await sessionDoc.save();

      let queued = false;

      try {
        queued = await publishEvaluationJob({
          interviewId: sessionDoc._id.toString(),
          userId: req.user._id.toString(),
        });
      } catch (err) {
        console.warn(
          "RabbitMQ publish failed, using direct fallback:",
          err.message
        );
      }

      if (queued) {
        console.log("RabbitMQ queued evaluation");

        return res.status(202).json({
          status: "evaluating",
          isCompleted: true,
          message: "Final evaluation is being generated.",
          interviewId: sessionDoc._id,
        });
      }

      // Direct fallback when RabbitMQ is offline
      console.log("RabbitMQ unavailable, running direct evaluation fallback");

      const completedInterview = await evaluateInterview(
        sessionDoc._id.toString()
      );

      return res.status(200).json({
        status: "completed",
        isCompleted: true,
        message: "Final evaluation generated successfully.",
        interviewId: completedInterview._id,
        interviewData: completedInterview,
      });
    }

    // ── INTERMEDIATE QUESTIONS (Q1–Q4) — generate follow-up ──
    const prompt = `You are a strict technical recruiter conducting a live voice interview. Review the question asked and the candidate's verbal reply:
Current Question: "${sessionDoc.questions[activeIndex].question}"
Candidate Verbal Response: "${answer}"

Based on their reply, challenge their conceptual gaps or ask the NEXT logical follow-up technical interview question.

STRICT VOICE INTERVIEW ROOM RULES:
1. Do NOT ask the candidate to write, implement, type, or generate code snippets.
2. The question must be 100% verbal-friendly. Challenge their understanding of system design, lifecycle states, middleware logic, hooks, or performance tradeoffs.
3. Keep it strictly to ONE concise sentence. Do not add filler text or polite remarks.`;

    const groq = getGroqClient();

    let chatCompletion;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

      chatCompletion = await groq.chat.completions.create(
        {
          messages: [{ role: "system", content: prompt }],
          model: LLM_MODEL,
        },
        { signal: controller.signal }
      );

      clearTimeout(timeout);
    } catch (llmErr) {
      console.error("submitAnswer LLM error:", llmErr.message);
      const statusCode = llmErr.status || 502;
      return res.status(statusCode).json({
        status: "fail",
        message:
          statusCode === 404
            ? `LLM model "${LLM_MODEL}" is unavailable. Contact support or update GROQ_MODEL env.`
            : "AI service is temporarily unavailable. Please try again shortly.",
      });
    }

    const nextQuestion =
      chatCompletion.choices[0].message.content.trim();

    sessionDoc.questions.push({ question: nextQuestion, answer: "" });
    sessionDoc.currentStep += 1;
    await sessionDoc.save();

    return res.status(200).json({
      status: "success",
      isCompleted: false,
      nextQuestion,
      questionText: nextQuestion,
      currentStep: sessionDoc.currentStep,
      currentQuestionIndex: sessionDoc.questions.length - 1,
    });
  } catch (err) {
    console.error("submitAnswer error:", err.message);
    return res.status(500).json({ message: err.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// INTERVIEW HISTORY — fetch all sessions for the authenticated user
// GET /api/interviews/history
// ────────────────────────────────────────────────────────────────────────────
export const getInterviewHistory = async (req, res) => {
  try {
    const logs = await Interview.find({ user: req.user?._id }).sort({
      createdAt: -1,
    });
    res.status(200).json(logs);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// GET SINGLE INTERVIEW BY ID
// GET /api/interviews/:id
// ────────────────────────────────────────────────────────────────────────────
export const getInterviewById = async (req, res) => {
  try {
    const interview = await Interview.findOne({
      _id: req.params.id,
      user: req.user?._id,
    });

    if (!interview) {
      return res.status(404).json({ message: "Interview not found" });
    }

    res.status(200).json(interview);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// RETRY FAILED EVALUATION
// POST /api/interviews/:id/retry-evaluation
// ────────────────────────────────────────────────────────────────────────────
export const retryInterviewEvaluation = async (req, res) => {
  try {
    const interview = await Interview.findOne({
      _id: req.params.id,
      user: req.user?._id,
    });

    if (!interview) {
      return res.status(404).json({ message: "Interview not found." });
    }

    if (interview.status !== "failed") {
      return res.status(400).json({
        message: "Only failed evaluations can be retried.",
      });
    }

    if (
      !Array.isArray(interview.questions) ||
      interview.questions.length < 5
    ) {
      return res.status(400).json({
        message:
          "Interview does not have enough answers for evaluation.",
      });
    }

    interview.status = "evaluating";
    interview.isFinished = false;
    interview.currentStep = 6;
    interview.overallFeedback =
      "Evaluation retry is queued. Your report is being regenerated.";

    await interview.save();

    await publishEvaluationJob({
      interviewId: interview._id.toString(),
      userId: req.user._id.toString(),
      retry: true,
    });

    res.status(202).json({
      status: "evaluating",
      message: "Evaluation retry queued successfully.",
      interviewId: interview._id,
    });
  } catch (err) {
    res.status(500).json({
      message: err.message || "Failed to retry evaluation.",
    });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// INTERVIEW ANALYTICS
// GET /api/interviews/analytics
// ────────────────────────────────────────────────────────────────────────────
export const getInterviewAnalytics = async (req, res) => {
  try {
    const interviews = await Interview.find({ user: req.user?._id })
      .sort({ createdAt: -1 })
      .lean();

    const completed = interviews.filter(
      (item) =>
        (item.status === "completed" || item.isFinished) &&
        typeof item.score === "number"
    );

    const failed = interviews.filter(
      (item) => item.status === "failed"
    );

    const totalInterviews = interviews.length;
    const completedInterviews = completed.length;
    const failedInterviews = failed.length;

    const averageScore =
      completed.length > 0
        ? Math.round(
          completed.reduce((sum, item) => sum + item.score, 0) /
          completed.length
        )
        : 0;

    const bestScore =
      completed.length > 0
        ? Math.max(...completed.map((item) => item.score))
        : 0;

    const latestScore =
      completed.length > 0 ? completed[0].score : 0;

    const progressOverTime = [...completed]
      .reverse()
      .map((item, index) => ({
        id: item._id,
        topic: item.topic,
        score: item.score,
        date: new Date(item.createdAt).toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
        }),
        label: `Attempt ${index + 1}`,
      }));

    const topicMap = {};

    completed.forEach((item) => {
      const topic = item.topic || "General";

      if (!topicMap[topic]) {
        topicMap[topic] = { topic, totalScore: 0, count: 0 };
      }

      topicMap[topic].totalScore += item.score;
      topicMap[topic].count += 1;
    });

    const topicPerformance = Object.values(topicMap)
      .map((item) => ({
        topic: item.topic,
        averageScore: Math.round(item.totalScore / item.count),
        attempts: item.count,
      }))
      .sort((a, b) => b.averageScore - a.averageScore);

    const weakAreas = topicPerformance
      .filter((item) => item.averageScore < 60)
      .map((item) => ({
        topic: item.topic,
        averageScore: item.averageScore,
        suggestion: `Focus more on ${item.topic} because your average score is below 60%.`,
      }));

    const recentInterviews = interviews.slice(0, 5).map((item) => {
      const status =
        item.status || (item.isFinished ? "completed" : "active");

      return {
        id: item._id,
        topic: item.topic,
        difficulty: item.difficulty,
        score:
          status === "completed" && typeof item.score === "number"
            ? item.score
            : null,
        status,
        date: new Date(item.createdAt).toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
      };
    });

    res.status(200).json({
      totalInterviews,
      completedInterviews,
      failedInterviews,
      averageScore,
      bestScore,
      latestScore,
      progressOverTime,
      topicPerformance,
      weakAreas,
      recentInterviews,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const abandonInterview = async (req, res) => {
  try {
    const { id } = req.params;
    const { lastStep, status } = req.body;

    const interview = await Interview.findByIdAndUpdate(
      id,
      {
        status: status || "abandoned",
        completedSteps: Number(lastStep) || 1,
      },
      { new: true }
    );

    if (!interview) {
      return res.status(404).json({ message: "Interview not found" });
    }

    return res.status(200).json({ success: true, interview });
  } catch (error) {
    console.error("Abandon interview error:", error);
    return res.status(500).json({ message: "Failed to update interview status" });
  }
};
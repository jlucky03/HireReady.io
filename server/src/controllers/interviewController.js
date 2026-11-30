import mongoose from "mongoose";
import Interview from "../models/Interview.js";
import { fetchInterviewTrends } from "../services/interviewTrendService.js";
import {
  OPEN_STATUSES,
  buildInterviewState,
  getTotalQuestions,
  isOpenStatus,
} from "../services/interviewLifecycle.js";
import { expireStaleEvaluations, runEvaluation } from "../services/evaluationRunner.js";
import { CREDIT_COSTS, spendCredits } from "../services/credits.js";

const NOT_ENOUGH_CREDITS_MESSAGE = `Not enough credits. Starting an interview requires ${CREDIT_COSTS.interview} credits.`;
import {
  RESUME_INTERVIEW_TOPIC,
  buildInterviewerMessages,
  buildResumeContext,
  buildTrendContext,
  sanitizeInterviewerOutput,
  isRepeatedQuestion,
  getFallbackQuestion,
} from "../services/interviewerPrompt.js";
import { DEFAULT_MODEL, annotateCall, callLLM } from "../services/llmClient.js";
import {
  cleanTargetConcepts,
  finalizeOpeningDecision,
  finalizeTurnDecision,
  openingGuidanceFor,
  planNextTurn,
  rankWeakConcepts,
  skillForTopic,
} from "../services/adaptiveEngine.js";
import SkillEvidence from "../models/SkillEvidence.js";
import { MEMORY_RULES } from "../services/skillMemory.js";
import { resolveInterviewMode } from "../services/interviewModes.js";
import { findNearDuplicate, loadQuestionHistory } from "../services/questionHistory.js";
import { snapshotPracticeLink } from "../services/prepMemory.js";

// Bump when the interviewer prompt in interviewerPrompt.js changes (used in AI usage reports).
const INTERVIEWER_PROMPT_VERSION = "interviewer-v1.7"; // v1.7: natural reactions to the actual answer, natural transitions
const LLM_TEMPERATURE = 0.6;
// Generous cap: reasoning models count hidden reasoning tokens toward this limit.
const LLM_MAX_TOKENS = Number(process.env.INTERVIEWER_MAX_TOKENS) || 2048;

// ── Interviewer turn: one LLM call with the full context-aware message list ──
const requestInterviewerTurn = (feature, messages, context) =>
  callLLM({
    feature,
    promptVersion: INTERVIEWER_PROMPT_VERSION,
    messages,
    temperature: LLM_TEMPERATURE,
    maxTokens: LLM_MAX_TOKENS,
    context,
  });

// Cleans the reply into one speakable question; never returns an empty question.
const resolveInterviewerQuestion = (chatCompletion, interview, logId) => {
  const previousQuestion = interview.questions?.at(-1)?.question || "";
  const cleaned = sanitizeInterviewerOutput(chatCompletion?.choices?.[0]?.message?.content, {
    opening: !interview.questions?.length,
    previousQuestion,
  });
  if (cleaned && !isRepeatedQuestion(interview, cleaned)) return { question: cleaned, usedFallback: false };

  console.warn(
    "Interviewer reply was empty, invalid or repeated; using fallback question."
  );
  annotateCall(logId, { outcome: "fallback" });
  return { question: getFallbackQuestion(interview), usedFallback: true };
};

// Repeat guard: if the new question obviously repeats an earlier one (this interview or
// the candidate's recent interviews), ask once more for a different angle. At most ONE extra
// generation; if that also repeats (or fails), the safe fallback question is used.
const MAX_REPEAT_REGENERATIONS = 1;

const avoidRepeatedQuestion = async ({ result, feature, messages, interview, context, earlierQuestions, logId }) => {
  if (result.usedFallback) return result;
  const previous = [...earlierQuestions, ...(interview.questions || []).map((q) => q.question)];
  let repeated = findNearDuplicate(result.question, previous);
  if (!repeated) return result;

  annotateCall(logId, { outcome: "invalid_output" });
  for (let attempt = 0; attempt < MAX_REPEAT_REGENERATIONS; attempt += 1) {
    try {
      const retry = await requestInterviewerTurn(
        feature,
        [
          ...messages,
          {
            role: "system",
            content: `Your draft repeated a question the candidate has already been asked: ${JSON.stringify(repeated)}. Ask about a different area or a clearly different angle instead. Follow the output format exactly.`,
          },
        ],
        context
      );
      const second = resolveInterviewerQuestion(retry.completion, interview, retry.logId);
      repeated = second.usedFallback ? "" : findNearDuplicate(second.question, previous);
      if (!second.usedFallback && !repeated) return { ...second, regenerated: true, logId: retry.logId };
      annotateCall(retry.logId, { outcome: "fallback" });
    } catch (err) {
      console.warn("Repeat regeneration failed; using the fallback question:", err.message);
      break;
    }
  }
  return { question: getFallbackQuestion(interview), usedFallback: true };
};

// Skill-memory snapshot for the adaptive engine. Only for topics that name a known
// skill; never blocks starting an interview.
const loadAdaptiveContext = async (userId, topic, skillKey = "") => {
  const skill = skillKey || skillForTopic(topic);
  if (!skill) return undefined;
  try {
    const evidence = await SkillEvidence.find({ user: userId, skill })
      .select("difficulty quality score topic evidenceMissing missingConcepts occurredAt")
      .sort({ occurredAt: -1 })
      .limit(MEMORY_RULES.maxEvidenceRows)
      .lean();
    // Weakest concepts first (worst actual score), from any interview mode.
    return { skill, targetConcepts: cleanTargetConcepts(rankWeakConcepts(evidence, skill)), source: "skill_memory" };
  } catch (err) {
    console.warn("Could not load skill memory for the adaptive engine:", err.message);
    return { skill, targetConcepts: [], source: "unavailable" };
  }
};

// ────────────────────────────────────────────────────────────────────────────
// START VOICE SESSION — Initialises a 5-question interview & returns Q1
// POST /api/interviews/start
// ────────────────────────────────────────────────────────────────────────────
export const startVoiceSession = async (req, res) => {
  try {
    const { difficulty, company, useTrends } = req.body;
    const userId = req.user?._id;

    // Quick pre-check so we don't call the AI for users who clearly can't pay.
    // The real, race-safe deduction happens after the interview is created.
    if (req.user.credits < CREDIT_COSTS.interview) {
      return res.status(402).json({ message: NOT_ENOUGH_CREDITS_MESSAGE });
    }

    if (!req.body.topic || !difficulty) {
      return res.status(400).json({
        message: "Missing parameters. Please provide topic and difficulty.",
      });
    }

    const isResume = req.body.topic.startsWith("RESUME_DATA_STREAM:");
    // Mode decides the topic (skill practice uses the skill's own name) and question count.
    const { mode, topic, skill, totalQuestions } = resolveInterviewMode({
      mode: req.body.mode,
      topic: req.body.topic,
      skill: req.body.skill,
      isResume,
    });

    // ── Optional: fetch recent interview trend context ──
    let trendContext = "";
    if (useTrends) {
      const trends = await fetchInterviewTrends({
        role: isResume ? "software engineer" : topic,
        company: company || undefined,
        mode: isResume ? "resume" : "standard", // the trend service knows only these two
        difficulty,
      });
      trendContext = buildTrendContext(trends);
    }

    // Interviewer context persisted on the interview and reused on every turn
    const interviewContext = {
      topic: isResume ? RESUME_INTERVIEW_TOPIC : topic,
      difficulty: difficulty.toLowerCase(),
      mode,
      skill,
      company: company || "",
      resumeContext: isResume
        ? buildResumeContext(topic.replace("RESUME_DATA_STREAM:", ""))
        : "",
      trendContext,
      totalQuestions,
      adaptiveContext: isResume ? undefined : await loadAdaptiveContext(userId, topic, skill),
      practiceLink: mode === "skill_practice" ? await snapshotPracticeLink(userId, skill) : undefined,
    };

    const questionHistory = await loadQuestionHistory({ user: userId, ...interviewContext });
    const openingMessages = buildInterviewerMessages(
      { ...interviewContext, questions: [] },
      { questionHistory, adaptiveGuidance: openingGuidanceFor(mode, interviewContext.adaptiveContext) }
    );

    let chatCompletion;
    let aiLogId;
    try {
      ({ completion: chatCompletion, logId: aiLogId } = await requestInterviewerTurn(
        "interviewer.first_question",
        openingMessages,
        { userId }
      ));
    } catch (llmErr) {
      console.error("startVoiceSession LLM error:", llmErr.message);
      const statusCode = llmErr.status || 502;
      return res.status(statusCode).json({
        status: "fail",
        message:
          statusCode === 404
            ? `LLM model "${DEFAULT_MODEL()}" is unavailable. Contact support or update GROQ_MODEL env.`
            : "AI service is temporarily unavailable. Please try again shortly.",
      });
    }

    const openingResult = await avoidRepeatedQuestion({
      result: resolveInterviewerQuestion(chatCompletion, { ...interviewContext, questions: [] }, aiLogId),
      feature: "interviewer.first_question",
      messages: openingMessages,
      interview: { ...interviewContext, questions: [] },
      context: { userId },
      earlierQuestions: questionHistory.map((q) => q.question),
      logId: aiLogId,
    });
    const { question: initialQuestion, usedFallback: openingFallback } = openingResult;

    // Create interview document with first question pre-loaded
    const newInterview = await Interview.create({
      user: userId,
      ...interviewContext,
      questions: [{ question: initialQuestion, answer: "" }],
      adaptiveDecisions: [finalizeOpeningDecision(mode, interviewContext.adaptiveContext, initialQuestion, openingFallback)],
      currentStep: 1,
      isFinished: false,
      status: "in_progress",
    });
    // The first question was generated before the interview existed; link its log row now.
    annotateCall(openingResult.logId || aiLogId, { interviewId: newInterview._id });
    if (openingResult.logId && openingResult.logId !== aiLogId) annotateCall(aiLogId, { interviewId: newInterview._id });

    // Charge only after the interview exists, atomically. If another request spent
    // the credits in the meantime, remove the interview and report 402.
    let remainingCredits;
    try {
      remainingCredits = await spendCredits(userId, CREDIT_COSTS.interview);
    } catch (creditErr) {
      console.error("Credit deduction failed after interview creation:", creditErr.message);
      remainingCredits = undefined;
    }

    if (typeof remainingCredits !== "number") {
      try {
        await Interview.deleteOne({ _id: newInterview._id });
      } catch (cleanupErr) {
        console.error("Could not remove unpaid interview:", cleanupErr.message);
      }
      return remainingCredits === null
        ? res.status(402).json({ message: NOT_ENOUGH_CREDITS_MESSAGE })
        : res.status(500).json({ status: "fail", message: "Failed to process credits. Please try again." });
    }

    return res.status(200).json({
      status: "success",
      sessionId: newInterview._id,
      interviewId: newInterview._id,
      currentQuestionIndex: 0,
      questionText: initialQuestion,
      question: initialQuestion,
      mode: newInterview.mode,
      topic: newInterview.topic,
      totalQuestions: newInterview.totalQuestions,
      remainingCredits,
    });
  } catch (err) {
    console.error("startVoiceSession error:", err.message);
    return res.status(500).json({
      message: err.message || "Unexpected voice session startup error.",
    });
  }
};

// Large or private fields never sent to the browser by read endpoints.
const PRIVATE_FIELDS = "-resumeContext -trendContext";

const evaluatingResponse = (res, interviewId) =>
  res.status(202).json({
    status: "evaluating",
    isCompleted: true,
    message: "Final evaluation is being generated.",
    interviewId,
  });

// Used when a conditional update did not match: another request changed the
// interview first (double click, retry, second tab). Tell the client the truth.
const respondWithCurrentState = async (res, owner) => {
  const fresh = await Interview.findOne(owner).select(PRIVATE_FIELDS);
  if (!fresh) return res.status(404).json({ message: "Active interview record not found." });
  if (fresh.status === "evaluating") return evaluatingResponse(res, fresh._id);
  return res.status(409).json({
    status: "out_of_sync",
    message: "This interview was already updated. Showing the current question.",
    state: buildInterviewState(fresh),
  });
};

// ────────────────────────────────────────────────────────────────────────────
// SUBMIT ANSWER — Saves candidate response, returns next Q or triggers eval
// POST /api/interviews/submit
//
// Safe against double submits: every write is a conditional update that only
// matches while the question being answered is still the current one.
// ────────────────────────────────────────────────────────────────────────────
export const submitAnswer = async (req, res) => {
  try {
    const { answer, interviewId, questionIndex } = req.body;
    const owner = { _id: interviewId, user: req.user._id };

    const sessionDoc = await Interview.findOne(owner);

    if (!sessionDoc) {
      return res.status(404).json({
        message: "Active interview record not found.",
      });
    }

    if (sessionDoc.status === "evaluating") {
      return evaluatingResponse(res, sessionDoc._id);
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
          "This interview's evaluation failed. Open the report to retry the evaluation.",
        interviewId: sessionDoc._id,
      });
    }

    if (!isOpenStatus(sessionDoc.status)) {
      return res.status(409).json({
        status: sessionDoc.status,
        message: "This interview can no longer accept answers.",
        interviewId: sessionDoc._id,
      });
    }

    const questionCount = sessionDoc.questions.length;
    const activeIndex = questionCount - 1;

    if (activeIndex < 0) {
      return res.status(400).json({
        message: "No active question found for this interview.",
      });
    }

    // The client answered a question that is no longer current (stale tab, late retry).
    if (Number.isInteger(questionIndex) && questionIndex !== activeIndex) {
      return res.status(409).json({
        status: "out_of_sync",
        message: "This question was already answered. Showing the current question.",
        state: buildInterviewState(sessionDoc),
      });
    }

    const totalQuestions = getTotalQuestions(sessionDoc);
    const answerPath = `questions.${activeIndex}.answer`;
    // Matches only while the interview is open and still has the same number of questions.
    const sameTurn = {
      ...owner,
      status: { $in: OPEN_STATUSES },
      questions: { $size: questionCount },
    };

    // ── FINAL QUESTION — save answer and move to "evaluating" in ONE atomic update ──
    if (questionCount >= totalQuestions) {
      const claimed = await Interview.findOneAndUpdate(
        sameTurn,
        {
          $set: {
            [answerPath]: answer,
            status: "evaluating",
            isFinished: false,
            currentStep: totalQuestions + 1,
          },
        },
        { new: true }
      );
      if (!claimed) return respondWithCurrentState(res, owner);

      const result = await runEvaluation(claimed._id, { userId: req.user._id.toString() });

      if (result.status === "queued") return evaluatingResponse(res, claimed._id);

      if (result.status === "completed") {
        return res.status(200).json({
          status: "completed",
          isCompleted: true,
          message: "Final evaluation generated successfully.",
          interviewId: result.interview._id,
          interviewData: result.interview,
        });
      }

      return res.status(200).json({
        status: "failed",
        isCompleted: true,
        message:
          "Your answers were saved, but the evaluation failed. You can retry it from the report.",
        interviewId: claimed._id,
      });
    }

    // ── INTERMEDIATE QUESTIONS — save the answer first ──
    // An unanswered slot is claimed only once; a duplicate request finds it taken.
    // If the slot is already answered (an earlier attempt saved the answer but the
    // next question failed), this is a retry and the answer may be updated.
    const slotAnswered = Boolean(sessionDoc.questions[activeIndex].answer?.trim());
    const answeredDoc = await Interview.findOneAndUpdate(
      slotAnswered ? sameTurn : { ...sameTurn, [answerPath]: { $in: ["", null] } },
      { $set: { [answerPath]: answer, status: "in_progress" } },
      { new: true }
    );
    if (!answeredDoc) return respondWithCurrentState(res, owner);

    // Adaptive engine: decide how to shape the next question from the answers so far.
    const plan = planNextTurn(answeredDoc);
    const followUpHistory = await loadQuestionHistory({
      user: answeredDoc.user,
      mode: answeredDoc.mode,
      topic: answeredDoc.topic,
      skill: answeredDoc.skill,
      excludeId: answeredDoc._id,
    });
    const followUpMessages = buildInterviewerMessages(answeredDoc, {
      adaptiveGuidance: plan.guidance,
      questionHistory: followUpHistory,
    });

    // Full conversation (all prior Q&A incl. the answer just given) + persisted context
    let chatCompletion;
    let aiLogId;
    try {
      ({ completion: chatCompletion, logId: aiLogId } = await requestInterviewerTurn(
        "interviewer.follow_up",
        followUpMessages,
        { interviewId: answeredDoc._id, userId: req.user._id }
      ));
    } catch (llmErr) {
      console.error("submitAnswer LLM error:", llmErr.message);
      const statusCode = llmErr.status || 502;
      return res.status(statusCode).json({
        status: "fail",
        answerSaved: true,
        message:
          statusCode === 404
            ? `LLM model "${DEFAULT_MODEL()}" is unavailable. Contact support or update GROQ_MODEL env.`
            : "AI service is temporarily unavailable. Your answer is saved, please press Submit again.",
      });
    }

    const { question: nextQuestion, usedFallback } = await avoidRepeatedQuestion({
      result: resolveInterviewerQuestion(chatCompletion, answeredDoc, aiLogId),
      feature: "interviewer.follow_up",
      messages: followUpMessages,
      interview: answeredDoc,
      context: { interviewId: answeredDoc._id, userId: req.user._id },
      earlierQuestions: followUpHistory.map((q) => q.question),
      logId: aiLogId,
    });
    // Recorded only when the server actually steered this turn (see adaptiveEngine.js).
    const decision = finalizeTurnDecision(plan, nextQuestion, usedFallback);

    // Only one request can append the next question for this turn.
    const advanced = await Interview.findOneAndUpdate(
      { ...owner, questions: { $size: questionCount } },
      {
        $push: {
          questions: { question: nextQuestion, answer: "" },
          ...(decision && { adaptiveDecisions: decision }),
        },
        $set: { currentStep: questionCount + 1, status: "in_progress" },
      },
      { new: true }
    );
    if (!advanced) return respondWithCurrentState(res, owner);

    return res.status(200).json({
      status: "success",
      isCompleted: false,
      nextQuestion,
      questionText: nextQuestion,
      currentStep: advanced.currentStep,
      currentQuestionIndex: advanced.questions.length - 1,
    });
  } catch (err) {
    console.error("submitAnswer error:", err.message);
    return res.status(500).json({ message: err.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// SESSION STATE — which question the client should show (server is the source of truth)
// GET /api/interviews/:id/state
// ────────────────────────────────────────────────────────────────────────────
export const getInterviewSessionState = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Interview not found" });
    }
    const owner = { _id: req.params.id, user: req.user._id };
    await expireStaleEvaluations(owner);

    const interview = await Interview.findOne(owner).select(
      "status totalQuestions questions.question questions.answer topic difficulty mode company"
    );
    if (!interview) {
      return res.status(404).json({ message: "Interview not found" });
    }

    return res.status(200).json({
      ...buildInterviewState(interview),
      topic: interview.topic,
      difficulty: interview.difficulty,
      mode: interview.mode,
      company: interview.company,
    });
  } catch (err) {
    console.error("getInterviewSessionState error:", err.message);
    return res.status(500).json({ message: "Failed to load interview state." });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// INTERVIEW HISTORY — fetch all sessions for the authenticated user
// GET /api/interviews/history
// ────────────────────────────────────────────────────────────────────────────
export const getInterviewHistory = async (req, res) => {
  try {
    await expireStaleEvaluations({ user: req.user._id });
    const logs = await Interview.find({ user: req.user._id })
      .select(PRIVATE_FIELDS)
      .sort({ createdAt: -1 });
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
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Interview not found" });
    }
    const owner = { _id: req.params.id, user: req.user._id };
    await expireStaleEvaluations(owner);

    const interview = await Interview.findOne(owner).select(PRIVATE_FIELDS);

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
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Interview not found." });
    }
    const owner = { _id: req.params.id, user: req.user._id };
    const interview = await Interview.findOne(owner).select("status totalQuestions questions.answer");

    if (!interview) {
      return res.status(404).json({ message: "Interview not found." });
    }

    if (interview.status !== "failed") {
      return res.status(400).json({
        message: "Only failed evaluations can be retried.",
      });
    }

    const totalQuestions = getTotalQuestions(interview);
    if (!Array.isArray(interview.questions) || interview.questions.length < totalQuestions) {
      return res.status(400).json({
        message:
          "Interview does not have enough answers for evaluation.",
      });
    }

    // Atomic: two retry clicks cannot both start an evaluation.
    const claimed = await Interview.findOneAndUpdate(
      { ...owner, status: "failed" },
      {
        $set: {
          status: "evaluating",
          isFinished: false,
          currentStep: totalQuestions + 1,
          overallFeedback: "Evaluation retry in progress. Your report is being regenerated.",
        },
      },
      { new: true }
    );
    if (!claimed) {
      return res.status(409).json({ message: "This evaluation is already being retried." });
    }

    const result = await runEvaluation(claimed._id, {
      userId: req.user._id.toString(),
      retry: true,
    });

    if (result.status === "queued") {
      return res.status(202).json({
        status: "evaluating",
        message: "Evaluation retry queued successfully.",
        interviewId: claimed._id,
      });
    }
    if (result.status === "completed") {
      return res.status(200).json({
        status: "completed",
        message: "Evaluation completed.",
        interviewId: claimed._id,
        interviewData: result.interview,
      });
    }
    return res.status(502).json({
      status: "failed",
      message: "The evaluation failed again. Please try once more in a moment.",
      interviewId: claimed._id,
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

// PAUSE — PATCH /api/interviews/:id/abandon (route name kept for compatibility)
// Owner-only. The status is decided by the server; request body values are ignored.
export const abandonInterview = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Interview not found" });
    }
    const owner = { _id: req.params.id, user: req.user._id };

    const paused = await Interview.findOneAndUpdate(
      { ...owner, status: { $in: OPEN_STATUSES } },
      { $set: { status: "paused" } },
      { new: true }
    ).select(PRIVATE_FIELDS);

    if (paused) {
      return res.status(200).json({ success: true, interview: buildInterviewState(paused) });
    }

    const existing = await Interview.findOne(owner).select("status");
    if (!existing) {
      return res.status(404).json({ message: "Interview not found" });
    }
    return res.status(409).json({
      success: false,
      status: existing.status,
      message: `This interview is ${existing.status} and cannot be paused.`,
    });
  } catch (error) {
    console.error("Abandon interview error:", error);
    return res.status(500).json({ message: "Failed to update interview status" });
  }
};
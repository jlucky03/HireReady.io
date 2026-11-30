// One evaluation path for submit, user retry and admin retry:
// queue the job, or evaluate directly if the queue is unavailable.
// Any failure ends in status "failed" so an interview can never stay
// "evaluating" forever.

import Interview from "../models/Interview.js";
import { publishEvaluationJob } from "../config/rabbitmq.js";
import { evaluateInterview } from "./evaluateInterview.js";
import { EVALUATION_STALE_MS } from "./interviewLifecycle.js";

const FAILED_MESSAGE =
  "Evaluation failed. Your answers are saved, so you can retry the evaluation.";
const STALE_MESSAGE =
  "Evaluation took too long and was stopped. Your answers are saved, so you can retry the evaluation.";

export const markEvaluationFailed = async (interviewId, message = FAILED_MESSAGE) => {
  try {
    await Interview.updateOne(
      { _id: interviewId, status: "evaluating" },
      { $set: { status: "failed", isFinished: false, overallFeedback: message } }
    );
  } catch (err) {
    console.error("Could not mark interview evaluation as failed:", err.message);
  }
};

/**
 * @returns {Promise<{status: "queued"} | {status: "completed", interview} | {status: "failed", error: string}>}
 */
export const runEvaluation = async (interviewId, jobDetails = {}) => {
  const id = String(interviewId);

  let queued = false;
  try {
    queued = await publishEvaluationJob({ interviewId: id, ...jobDetails });
  } catch (err) {
    console.warn("Evaluation queue publish failed, evaluating directly:", err.message);
  }
  if (queued) return { status: "queued" };

  try {
    const interview = await evaluateInterview(id);
    return { status: "completed", interview };
  } catch (err) {
    console.error("Direct evaluation failed:", err.message);
    await markEvaluationFailed(id);
    return { status: "failed", error: err.message };
  }
};

// Evaluations stuck longer than EVALUATION_STALE_MS (e.g. worker down) become "failed".
// The updatedAt condition means a worker that finishes meanwhile always wins.
export const expireStaleEvaluations = async (filter) => {
  try {
    await Interview.updateMany(
      { ...filter, status: "evaluating", updatedAt: { $lt: new Date(Date.now() - EVALUATION_STALE_MS) } },
      { $set: { status: "failed", isFinished: false, overallFeedback: STALE_MESSAGE } }
    );
  } catch (err) {
    console.error("Could not expire stale evaluations:", err.message);
  }
};

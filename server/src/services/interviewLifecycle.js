// Interview lifecycle rules (pure functions, no database access).
//
//   in_progress ──pause──▶ paused ──resume/submit──▶ in_progress
//   in_progress ──final answer──▶ evaluating ──▶ completed
//                                            └──▶ failed ──retry──▶ evaluating
//
// "active" and "abandoned" were written by older code. They are still accepted
// so existing interviews keep working: active = in_progress, abandoned = paused.

export const DEFAULT_TOTAL_QUESTIONS = 5;

// Statuses in which the interview still accepts answers.
export const OPEN_STATUSES = ["in_progress", "paused", "active", "abandoned"];

// An evaluation that has not finished within this time is treated as failed,
// so the user can retry instead of waiting forever.
export const EVALUATION_STALE_MS = 3 * 60 * 1000;

export const isOpenStatus = (status) => OPEN_STATUSES.includes(status);

export const normalizeStatus = (status) => {
  if (!status || status === "active") return "in_progress";
  if (status === "abandoned") return "paused";
  return status;
};

export const getTotalQuestions = (interview) =>
  Number(interview?.totalQuestions) > 0
    ? Number(interview.totalQuestions)
    : DEFAULT_TOTAL_QUESTIONS;

const hasAnswer = (question) => String(question?.answer || "").trim().length > 0;

/**
 * Small, safe summary the client uses to show the right question.
 * Never includes resume text or other large/private fields.
 */
export const buildInterviewState = (interview) => {
  const questions = Array.isArray(interview?.questions) ? interview.questions : [];
  const totalQuestions = getTotalQuestions(interview);
  const open = isOpenStatus(interview?.status || "in_progress");
  const lastIndex = questions.length - 1;
  const last = questions[lastIndex];

  // The answer to the current question is saved but generating the next
  // question failed (e.g. AI timeout). The client should resubmit.
  const awaitingNextQuestion =
    open && Boolean(last) && hasAnswer(last) && questions.length < totalQuestions;

  return {
    interviewId: interview?._id ? String(interview._id) : null,
    status: normalizeStatus(interview?.status),
    totalQuestions,
    answeredCount: questions.filter(hasAnswer).length,
    questionIndex: Math.max(lastIndex, 0),
    currentQuestion: open && last ? last.question : null,
    awaitingNextQuestion,
    savedAnswer: awaitingNextQuestion ? last.answer : "",
  };
};

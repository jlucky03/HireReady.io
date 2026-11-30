// Conversation history for the interview room and report helpers (pure, unit-tested
// in test/interviewConversation.test.js).

const clean = (value) => String(value || "").trim();

/** Answered exchanges before the current question, from the server's interview record. */
export const buildConversation = (questions = [], currentIndex = 0) =>
  (Array.isArray(questions) ? questions : [])
    .slice(0, Math.max(0, currentIndex))
    .map((q) => ({ question: clean(q?.question), answer: clean(q?.answer) }))
    .filter((entry) => entry.question && entry.answer);

/** Adds the exchange just answered; a repeated submit of the same question replaces it. */
export const appendExchange = (conversation, question, answer) => {
  const entry = { question: clean(question), answer: clean(answer) };
  if (!entry.question || !entry.answer) return conversation;
  const last = conversation.at(-1);
  if (last && last.question === entry.question) return [...conversation.slice(0, -1), entry];
  return [...conversation, entry];
};

const FOLLOWED_CONVERSATION = {
  reason: "The interviewer chose this from your previous answer and the conversation so far.",
};

/**
 * "Why this question" for a report card. Since adaptive-v1.1 the server records a decision
 * only when it steered a turn; other turns were chosen by the interviewer from the
 * conversation, and say so. Older interviews (adaptive-v1, or none) are shown unchanged.
 */
export const decisionForQuestion = (decisions, index) => {
  const list = Array.isArray(decisions) ? decisions : [];
  const found = list.find((d) => d.questionIndex === index);
  if (found) return found;
  const conversationalEngine = list.some((d) => d.engineVersion && d.engineVersion !== "adaptive-v1");
  return index > 0 && conversationalEngine ? FOLLOWED_CONVERSATION : undefined;
};

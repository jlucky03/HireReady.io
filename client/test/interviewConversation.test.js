import test from "node:test";
import assert from "node:assert/strict";
import { appendExchange, buildConversation, decisionForQuestion } from "../src/utils/interviewConversation.js";

const QUESTIONS = [
  { question: "Q1?", answer: "first answer" },
  { question: "Q2?", answer: "second answer" },
  { question: "Q3?", answer: "" }, // current, unanswered
];

test("conversation holds answered exchanges before the current question only", () => {
  assert.deepEqual(buildConversation(QUESTIONS, 2), [
    { question: "Q1?", answer: "first answer" },
    { question: "Q2?", answer: "second answer" },
  ]);
  // The current question's saved answer (awaiting the next question) is not history yet.
  assert.equal(buildConversation([{ question: "Q1?", answer: "saved" }], 0).length, 0);
  assert.deepEqual(buildConversation(undefined, 3), []);
  assert.deepEqual(buildConversation([{ question: "  ", answer: "x" }, { question: "Q", answer: "  " }], 2), []);
});

test("appending an answered exchange never duplicates a retried submit", () => {
  const once = appendExchange([], "Q1?", "  my answer ");
  assert.deepEqual(once, [{ question: "Q1?", answer: "my answer" }]);
  const retried = appendExchange(once, "Q1?", "my edited answer");
  assert.deepEqual(retried, [{ question: "Q1?", answer: "my edited answer" }]);
  assert.equal(appendExchange(retried, "Q2?", "next").length, 2);
  assert.equal(appendExchange(retried, "Q2?", "   "), retried, "empty answers are ignored");
});

test("report reasons: recorded decisions win; conversational turns say who chose them; old interviews unchanged", () => {
  const v11 = [
    { questionIndex: 0, action: "opening", reason: "Opening question.", engineVersion: "adaptive-v1.1" },
    { questionIndex: 2, action: "simplify", reason: "Stepped back.", engineVersion: "adaptive-v1.1" },
  ];
  assert.equal(decisionForQuestion(v11, 0).reason, "Opening question.");
  assert.equal(decisionForQuestion(v11, 2).reason, "Stepped back.");
  assert.match(decisionForQuestion(v11, 1).reason, /chose this from your previous answer/);

  const v1 = [{ questionIndex: 0, action: "opening", reason: "Opening.", engineVersion: "adaptive-v1" }];
  assert.equal(decisionForQuestion(v1, 1), undefined, "adaptive-v1 recorded every turn; no invented reason");
  assert.equal(decisionForQuestion(undefined, 1), undefined, "interviews before the adaptive engine");
});

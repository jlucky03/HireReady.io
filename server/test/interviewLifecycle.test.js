// Run from server/:  node --test test/interviewLifecycle.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OPEN_STATUSES,
  buildInterviewState,
  getTotalQuestions,
  isOpenStatus,
  normalizeStatus,
} from "../src/services/interviewLifecycle.js";

const q = (question, answer = "") => ({ question, answer });

test("open statuses accept answers; evaluating/completed/failed do not", () => {
  for (const status of ["in_progress", "paused", "active", "abandoned"]) {
    assert.equal(isOpenStatus(status), true, status);
  }
  for (const status of ["evaluating", "completed", "failed", undefined, "something"]) {
    assert.equal(isOpenStatus(status), false, String(status));
  }
  assert.deepEqual(OPEN_STATUSES, ["in_progress", "paused", "active", "abandoned"]);
});

test("legacy statuses are normalised for the client", () => {
  assert.equal(normalizeStatus("active"), "in_progress");
  assert.equal(normalizeStatus("abandoned"), "paused");
  assert.equal(normalizeStatus(undefined), "in_progress");
  assert.equal(normalizeStatus("completed"), "completed");
});

test("total questions defaults to 5 for old or invalid documents", () => {
  assert.equal(getTotalQuestions({}), 5);
  assert.equal(getTotalQuestions({ totalQuestions: 0 }), 5);
  assert.equal(getTotalQuestions({ totalQuestions: 8 }), 8);
});

test("state points at the LAST question (the one the server will save the answer to)", () => {
  const state = buildInterviewState({
    _id: "abc",
    status: "paused",
    totalQuestions: 5,
    questions: [q("Q1", "a1"), q("Q2", "a2"), q("Q3")],
  });
  assert.equal(state.interviewId, "abc");
  assert.equal(state.status, "paused");
  assert.equal(state.questionIndex, 2);
  assert.equal(state.currentQuestion, "Q3");
  assert.equal(state.answeredCount, 2);
  assert.equal(state.awaitingNextQuestion, false);
  assert.equal(state.savedAnswer, "");
});

test("answer saved but next question missing is reported (AI failed mid-turn)", () => {
  const state = buildInterviewState({
    _id: "abc",
    status: "in_progress",
    questions: [q("Q1", "a1"), q("Q2", "my saved answer")],
  });
  assert.equal(state.awaitingNextQuestion, true);
  assert.equal(state.savedAnswer, "my saved answer");
  assert.equal(state.questionIndex, 1);
});

test("finished interviews expose no current question, so the client opens the report", () => {
  for (const status of ["evaluating", "completed", "failed"]) {
    const state = buildInterviewState({
      _id: "abc",
      status,
      questions: [q("Q1", "a"), q("Q2", "a"), q("Q3", "a"), q("Q4", "a"), q("Q5", "a")],
    });
    assert.equal(state.currentQuestion, null, status);
    assert.equal(state.awaitingNextQuestion, false, status);
  }
});

test("last question fully answered is not 'awaiting next question'", () => {
  const state = buildInterviewState({
    _id: "abc",
    status: "in_progress",
    totalQuestions: 2,
    questions: [q("Q1", "a"), q("Q2", "a")],
  });
  assert.equal(state.awaitingNextQuestion, false);
});

test("state never includes private fields", () => {
  const state = buildInterviewState({
    _id: "abc",
    status: "in_progress",
    resumeContext: "SECRET RESUME",
    questions: [q("Q1")],
  });
  assert.equal(JSON.stringify(state).includes("SECRET"), false);
});

test("empty or missing documents do not crash", () => {
  const state = buildInterviewState({});
  assert.equal(state.interviewId, null);
  assert.equal(state.questionIndex, 0);
  assert.equal(state.currentQuestion, null);
});

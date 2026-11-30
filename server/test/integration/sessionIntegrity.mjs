// Integration test for interview session integrity (Phase 1B).
// Requirements: local MongoDB on 127.0.0.1:27017. Uses a fake Groq server (no AI cost).
// Run from server/:  node test/integration/sessionIntegrity.mjs

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { startHarness } from "./harness.mjs";

const API = "/api/interviews";
const { fake, db, call, check, stop } = await startHarness({ port: 5099 });

const submit = (interviewId, questionIndex, answer = "A meaningful answer about caching and queues.") =>
  call("POST", `${API}/submit`, { interviewId, questionIndex, answer });
const state = (id) => call("GET", `${API}/${id}/state`);
const oid = (id) => new mongoose.Types.ObjectId(id);

let failed = 1;
try {
  const start = await call("POST", `${API}/start`, { topic: "System Design", difficulty: "medium" });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const id = String(start.data.interviewId);
  const devUser = await db.collection("users").findOne({});

  await check("state endpoint returns question 0 after start", async () => {
    const s = await state(id);
    assert.equal(s.status, 200);
    assert.equal(s.data.questionIndex, 0);
    assert.equal(s.data.currentQuestion, start.data.question);
    assert.equal(s.data.status, "in_progress");
  });

  await check("answer for a non-current question index is rejected (409 out_of_sync)", async () => {
    const r = await submit(id, 1);
    assert.equal(r.status, 409);
    assert.equal(r.data.status, "out_of_sync");
    assert.equal(r.data.state.questionIndex, 0);
  });

  await check("two simultaneous submits create exactly ONE next question", async () => {
    fake.delayMs = 400;
    const [a, b] = await Promise.all([submit(id, 0), submit(id, 0)]);
    fake.delayMs = 0;
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((await state(id)).data.questionIndex, 1);
    const doc = await db.collection("interviews").findOne({ _id: oid(id) });
    assert.equal(doc.questions.length, 2, "no duplicate question appended");
  });

  await check("a late retry of an already-answered question gets the current state", async () => {
    const r = await submit(id, 0);
    assert.equal(r.status, 409);
    assert.equal(r.data.state.questionIndex, 1);
  });

  await check("AI failure keeps the answer; resubmitting continues (and can update the answer)", async () => {
    fake.failInterviewer = true;
    const failedSubmit = await submit(id, 1, "First attempt answer.");
    fake.failInterviewer = false;
    assert.ok(failedSubmit.status >= 500, `expected 5xx, got ${failedSubmit.status}`);
    assert.equal(failedSubmit.data.answerSaved, true);
    const s = await state(id);
    assert.equal(s.data.awaitingNextQuestion, true);
    assert.equal(s.data.savedAnswer, "First attempt answer.");

    const ok = await submit(id, 1, "Edited answer after the outage.");
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.currentQuestionIndex, 2);
    const doc = await db.collection("interviews").findOne({ _id: oid(id) });
    assert.equal(doc.questions[1].answer, "Edited answer after the outage.");
    assert.equal(doc.questions.length, 3);
  });

  await check("pause ignores client-supplied status and sets 'paused'", async () => {
    const r = await call("PATCH", `${API}/${id}/abandon`, { status: "completed", lastStep: 99 });
    assert.equal(r.status, 200);
    assert.equal(r.data.interview.status, "paused");
    const s = await state(id);
    assert.equal(s.data.status, "paused");
    assert.equal(s.data.questionIndex, 2, "resume points at the real current question");
  });

  await check("submitting after pause resumes the interview", async () => {
    assert.equal((await submit(id, 2)).status, 200);
    assert.equal((await state(id)).data.status, "in_progress");
    const r2 = await submit(id, 3);
    assert.equal(r2.status, 200);
    assert.equal(r2.data.currentQuestionIndex, 4);
  });

  await check("final answer + evaluation failure ends in 'failed', never stuck in 'evaluating'", async () => {
    fake.failEvaluation = true;
    const r = await submit(id, 4);
    fake.failEvaluation = false;
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "failed");
    const s = await state(id);
    assert.equal(s.data.status, "failed");
    assert.equal(s.data.currentQuestion, null);
  });

  await check("retry of a failed evaluation completes; a second retry is rejected", async () => {
    const r = await call("POST", `${API}/${id}/retry-evaluation`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.status, "completed");
    assert.equal(typeof r.data.interviewData.score, "number");
    assert.equal((await call("POST", `${API}/${id}/retry-evaluation`)).status, 400);
  });

  await check("submitting to a completed interview does not change it", async () => {
    const r = await submit(id, 4);
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "completed");
  });

  await check("history and report responses do not include stored resume text", async () => {
    await db.collection("interviews").updateOne(
      { _id: oid(id) },
      { $set: { resumeContext: "PRIVATE RESUME TEXT", trendContext: "trend" } }
    );
    const history = await call("GET", `${API}/history`);
    const report = await call("GET", `${API}/${id}`);
    assert.equal(JSON.stringify(history.data).includes("PRIVATE RESUME TEXT"), false);
    assert.equal(JSON.stringify(report.data).includes("PRIVATE RESUME TEXT"), false);
  });

  await check("another user's interview is invisible (state, submit, pause, retry -> 404)", async () => {
    const other = await db.collection("users").insertOne({
      firebaseUid: "other-user", email: "other@example.test", role: "user", credits: 5,
    });
    const otherInterview = await db.collection("interviews").insertOne({
      user: other.insertedId, topic: "Other", difficulty: "easy", status: "in_progress",
      totalQuestions: 5, questions: [{ question: "Their Q1?", answer: "" }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const otherId = String(otherInterview.insertedId);
    assert.equal((await state(otherId)).status, 404);
    assert.equal((await submit(otherId, 0)).status, 404);
    assert.equal((await call("PATCH", `${API}/${otherId}/abandon`)).status, 404);
    assert.equal((await call("POST", `${API}/${otherId}/retry-evaluation`)).status, 404);
    const untouched = await db.collection("interviews").findOne({ _id: otherInterview.insertedId });
    assert.equal(untouched.status, "in_progress");
    assert.equal(untouched.questions[0].answer, "");
  });

  await check("an evaluation stuck for >3 minutes becomes 'failed' (retry possible)", async () => {
    const old = new Date(Date.now() - 10 * 60 * 1000);
    const stuck = await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Stuck", difficulty: "easy", status: "evaluating", totalQuestions: 5,
      questions: Array.from({ length: 5 }, (_, i) => ({ question: `Q${i + 1}?`, answer: "a" })),
      createdAt: old, updatedAt: old,
    });
    const history = await call("GET", `${API}/history`);
    assert.equal(history.data.find((x) => x._id === String(stuck.insertedId)).status, "failed");
  });

  await check("a fresh 'evaluating' interview is NOT expired early", async () => {
    const fresh = await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Fresh", difficulty: "easy", status: "evaluating", totalQuestions: 5,
      questions: [{ question: "Q?", answer: "a" }], createdAt: new Date(), updatedAt: new Date(),
    });
    assert.equal((await state(String(fresh.insertedId))).data.status, "evaluating");
  });

  await check("legacy 'abandoned' interview resumes at the right question", async () => {
    const legacy = await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Legacy", difficulty: "medium", status: "abandoned", totalQuestions: 5,
      questions: [{ question: "Old Q1?", answer: "old answer" }, { question: "Old Q2?", answer: "" }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const legacyId = String(legacy.insertedId);
    const s = await state(legacyId);
    assert.equal(s.data.status, "paused");
    assert.equal(s.data.questionIndex, 1);
    assert.equal(s.data.currentQuestion, "Old Q2?");
    assert.equal((await submit(legacyId, 1)).status, 200);
  });

  await check("two simultaneous FINAL submits run the evaluation once", async () => {
    const last = await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Final race", difficulty: "easy", status: "in_progress", totalQuestions: 5,
      questions: [
        ...Array.from({ length: 4 }, (_, i) => ({ question: `Q${i + 1}?`, answer: "a" })),
        { question: "Q5?", answer: "" },
      ],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const before = fake.evaluationCalls;
    fake.delayMs = 400;
    const [a, b] = await Promise.all([submit(String(last.insertedId), 4), submit(String(last.insertedId), 4)]);
    fake.delayMs = 0;
    assert.equal(fake.evaluationCalls - before, 1, "evaluation ran exactly once");
    assert.ok([a.data.status, b.data.status].includes("completed"));
  });

  await check("invalid interview id returns 404, not 500", async () => {
    assert.equal((await state("not-an-id")).status, 404);
    assert.equal((await call("GET", `${API}/not-an-id`)).status, 404);
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

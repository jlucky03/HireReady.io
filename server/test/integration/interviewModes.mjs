// Integration test for interview modes (Phase 8) through the real API.
// Requirements: local MongoDB on 127.0.0.1:27017. Run from server/:
//   node test/integration/interviewModes.mjs

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { startHarness } from "./harness.mjs";

const { fake, db, call, check, stop } = await startHarness({ port: 5092 });

const ANSWER = "I would put a load balancer in front of stateless API servers so they scale horizontally.";
const load = (id) => db.collection("interviews").findOne({ _id: new mongoose.Types.ObjectId(id) });
const systemPrompt = () => fake.lastInterviewerPayload.messages[0].content;
const start = (body) => call("POST", "/api/interviews/start", { difficulty: "medium", ...body });

let failed = 1;
try {
  await check("standard is the default: 5 questions, mode returned", async () => {
    const r = await start({ topic: "MERN Stack" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.mode, r.data.totalQuestions, r.data.topic], ["standard", 5, "MERN Stack"]);
    assert.equal(/Session type:/.test(systemPrompt()), false);
  });

  await check("quick mode: 3 questions end to end, then a completed evaluation", async () => {
    const r = await start({ topic: "MERN Stack", mode: "quick" });
    assert.equal(r.data.totalQuestions, 3);
    assert.match(systemPrompt(), /short warm-up of 3 questions/);
    const id = String(r.data.interviewId);
    const state = await call("GET", `/api/interviews/${id}/state`);
    assert.equal(state.data.totalQuestions, 3);
    let last;
    for (let i = 0; i < 3; i += 1) {
      last = await call("POST", "/api/interviews/submit", { interviewId: id, questionIndex: i, answer: ANSWER });
    }
    assert.equal(last.data.status, "completed", JSON.stringify(last.data));
    const doc = await load(id);
    assert.equal(doc.questions.length, 3);
    assert.equal(doc.questions.every((q) => q.evaluation), true);
    // adaptive-v1.1: ordinary answers are not steered, so only the opening decision is recorded.
    assert.deepEqual(doc.adaptiveDecisions.map((d) => d.action), ["opening"]);
  });

  await check("skill practice uses the skill's name as topic and its memory by key", async () => {
    const devUser = await db.collection("users").findOne({ firebaseUid: /^local-dev-/ });
    await db.collection("skillevidences").insertOne({
      user: devUser._id, interview: new mongoose.Types.ObjectId(), questionIndex: 0, skill: "caching", score: 20,
      difficulty: "medium", quality: "partial", evidenceMissing: false, occurredAt: new Date(),
      missingConcepts: ["cache invalidation"],
    });
    const r = await start({ topic: "something unrelated", mode: "skill_practice", skill: "caching" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.mode, r.data.topic, r.data.totalQuestions], ["skill_practice", "Caching (e.g. Redis)", 5]);
    const doc = await load(String(r.data.interviewId));
    assert.equal(doc.skill, "caching");
    assert.deepEqual(doc.adaptiveContext.targetConcepts, ["cache invalidation"]);
    assert.match(systemPrompt(), /targeted practice on one skill/);
    assert.ok(systemPrompt().includes(JSON.stringify("Caching (e.g. Redis)")));
  });

  await check("invalid mode requests are rejected before any AI call or charge", async () => {
    const before = (await db.collection("users").findOne({ firebaseUid: /^local-dev-/ })).credits;
    for (const bad of [
      { topic: "x y", mode: "skill_practice" },
      { topic: "x y", mode: "skill_practice", skill: "other" },
      { topic: "x y", mode: "marathon" },
    ]) {
      assert.equal((await start(bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await db.collection("users").findOne({ firebaseUid: /^local-dev-/ })).credits, before);
  });

  await check("a resume payload is always resume mode, whatever mode is sent", async () => {
    const r = await start({ topic: "RESUME_DATA_STREAM: Built a Node.js API with Redis caching.", mode: "quick" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.mode, "resume");
    assert.equal(r.data.totalQuestions, 5);
    assert.equal((await load(String(r.data.interviewId))).adaptiveContext, undefined);
  });

  await check("every mode costs the same credits", async () => {
    const user = () => db.collection("users").findOne({ firebaseUid: /^local-dev-/ });
    const costs = [];
    for (const body of [{ topic: "MERN Stack" }, { topic: "MERN Stack", mode: "quick" }, { topic: "SQL", mode: "skill_practice", skill: "sql" }]) {
      const before = (await user()).credits;
      await start(body);
      costs.push(before - (await user()).credits);
    }
    assert.deepEqual(costs, [3, 3, 3]);
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

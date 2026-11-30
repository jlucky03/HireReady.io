// Integration test for the learning loop (Phase 13): baseline → practice → retest,
// plan snapshot, retest reminders and the cross-user report script.
// Requirements: local MongoDB on 127.0.0.1:27017. Run from server/:
//   node test/integration/learningLoop.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { TEST_DB_URI, startHarness } from "./harness.mjs";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { fake, db, call, check, stop } = await startHarness({ port: 5091 });

const GOOD = [
  "I would add an index on the columns used in the where clause and joins.",
  "A transaction groups statements so they all commit or all roll back together.",
  "Normalisation removes duplicated data by splitting it into related tables.",
  "An inner join keeps only rows that match in both tables being joined.",
  "I would read the query plan to find full table scans and missing indexes.",
];
const rubric = (n) => ({ correctness: n, understanding: n, completeness: n, reasoning: n, practical: n });
const interviews = () => db.collection("interviews");
const load = (id) => interviews().findOne({ _id: new mongoose.Types.ObjectId(id) });

/** Runs a full interview where every answer gets rubric n (score = n × 25) for `skill`. */
const runInterview = async (startBody, n, skill = "sql") => {
  Object.assign(fake, { evaluationSkill: skill, evaluationRubric: rubric(n), evaluationMode: "valid" });
  const start = await call("POST", "/api/interviews/start", { difficulty: "medium", ...startBody });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const id = String(start.data.interviewId);
  let final;
  for (let i = 0; i < start.data.totalQuestions; i += 1) {
    final = await call("POST", "/api/interviews/submit", { interviewId: id, questionIndex: i, answer: GOOD[i] });
  }
  assert.equal(final.data.status, "completed", JSON.stringify(final.data));
  return id;
};
const loop = async () => {
  const r = await call("GET", "/api/prep/learning-loop");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

let failed = 1;
try {
  let practiceId;
  await check("a practice interview started for a weak skill snapshots the plan item it followed", async () => {
    await runInterview({ topic: "Databases" }, 1); // baseline: SQL 25 (weak)
    practiceId = await runInterview({ topic: "SQL", mode: "skill_practice", skill: "sql" }, 2); // session 50
    const doc = await load(practiceId);
    assert.equal(doc.practiceLink.fromPlan, true);
    assert.equal(doc.practiceLink.rank, 1);
    assert.equal(doc.practiceLink.kind, "fix_weakness");
    assert.equal(doc.practiceLink.planLevel, 25);
    assert.equal(doc.practiceLink.recommenderVersion, "recommender-v1");
  });

  await check("the grader is told which skill a practice session targets", async () => {
    const system = fake.lastEvaluationPayload.messages[0].content;
    assert.match(system, /targeted practice session on the skill "sql"/);
    assert.equal((await load(practiceId)).evaluationVersion, "evaluation-v2.1");
  });

  await check("before a retest: baseline and session are shown, the result is pending", async () => {
    const data = await loop();
    assert.equal(data.version, "learning-loop-v1");
    const p = data.practices[0];
    assert.equal(p.interviewId, practiceId);
    assert.deepEqual([p.baseline.level, p.baseline.source, p.sessionScore, p.outcome], [25, "before_practice", 50, "awaiting_retest"]);
    assert.deepEqual(data.retestDue, [], "not due on the same day");
    assert.match(data.notes[0], /after a retest/);
  });

  await check("after a retest the change is measured against the baseline", async () => {
    const retestId = await runInterview({ topic: "SQL", mode: "skill_practice", skill: "sql" }, 3); // 75
    const data = await loop();
    const first = data.practices.find((p) => p.interviewId === practiceId);
    assert.equal(first.retest.interviewId, retestId);
    assert.equal(first.retest.score, 75);
    assert.equal(first.delta, 50);
    assert.equal(first.outcome, "improved");
    assert.equal(data.summary.fromPlan.improved, 1);
    assert.equal(data.summary.fromPlan.meanChange, 50);
    // The retest is itself a practice session, waiting for its own retest.
    const second = data.practices.find((p) => p.interviewId === retestId);
    assert.equal(second.baseline.level, 38); // (25×5 + 50×5) / 10 = 37.5
    assert.equal(second.outcome, "awaiting_retest");
  });

  await check("a practice on a skill outside the plan is counted separately and gets a retest reminder", async () => {
    const id = await runInterview({ topic: "Caching", mode: "skill_practice", skill: "caching" }, 2, "caching");
    assert.equal((await load(id)).practiceLink.fromPlan, false);
    // Move it 3 days into the past (interview and its evidence).
    const past = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await interviews().updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: past } });
    await db.collection("skillevidences").updateMany({ interview: new mongoose.Types.ObjectId(id) }, { $set: { occurredAt: past } });
    const data = await loop();
    assert.equal(data.summary.notFromPlan.sessions, 1);
    assert.deepEqual(data.retestDue.map((r) => [r.skill, r.daysSince]), [["caching", 3]]);
    assert.deepEqual(data.retestDue[0].practice, { mode: "skill_practice", skill: "caching", topic: "Caching (e.g. Redis)", difficulty: "medium" });
  });

  await check("another user's practice sessions never appear", async () => {
    const other = await db.collection("users").insertOne({ firebaseUid: "loop-other", email: "loop-other@example.test", credits: 0 });
    await interviews().insertOne({
      user: other.insertedId, topic: "SQL", difficulty: "easy", mode: "skill_practice", skill: "sql", status: "completed",
      questions: [], createdAt: new Date(), updatedAt: new Date(),
    });
    assert.equal((await loop()).summary.all.sessions, 3);
  });

  await check("the cross-user report script summarises sessions (aggregate numbers only)", async () => {
    const run = spawnSync(process.execPath, ["scripts/learningLoopReport.js"], {
      cwd: SERVER_DIR,
      env: { ...process.env, MONGO_URI: TEST_DB_URI },
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Learning loop: 4 practice session\(s\) from 2 user\(s\)/);
    assert.match(run.stdout, /from_plan/);
    assert.equal(/@/.test(run.stdout), false, "no emails in the output");
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

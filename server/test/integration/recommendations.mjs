// Integration test for personalised recommendations (Phase 5) through the real API.
// Requirements: local MongoDB on 127.0.0.1:27017. Run from server/:
//   node test/integration/recommendations.mjs

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { startHarness } from "./harness.mjs";

const { fake, db, call, check, stop } = await startHarness({ port: 5094 });

const GOOD = [
  "I would put a load balancer in front of stateless API servers so they scale horizontally.",
  "Reads go to a Redis cache with a short TTL and writes invalidate the affected keys.",
  "Messages are written to a partitioned log so each conversation keeps its order.",
  "If a worker crashes the message is redelivered and processing is idempotent.",
  "I would monitor latency percentiles and error rates and alert on the p95.",
];
const runInterview = async (answers) => {
  const start = await call("POST", "/api/interviews/start", { topic: "System Design", difficulty: "medium" });
  const id = String(start.data.interviewId);
  let final;
  for (let i = 0; i < answers.length; i += 1) {
    final = await call("POST", "/api/interviews/submit", { interviewId: id, questionIndex: i, answer: answers[i] });
  }
  assert.equal(final.data.status, "completed", JSON.stringify(final.data));
};
const recommendations = async () => {
  const r = await call("GET", "/api/prep/recommendations");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

let failed = 1;
try {
  await check("no interviews yet: no items, an honest note", async () => {
    const r = await recommendations();
    assert.equal(r.version, "recommender-v1");
    assert.deepEqual(r.items, []);
    assert.match(r.notes[0], /Complete an interview/);
  });

  await check("after two interviews the weak skill is first, with reasons, concepts and a practice suggestion", async () => {
    // sql gets two blank answers per interview (weak); system design scores 75 (strong).
    fake.evaluationSkillByIndex = { 3: "sql", 4: "sql" };
    await runInterview([...GOOD.slice(0, 3), "idk", "no idea"]);
    await runInterview([...GOOD.slice(0, 3), "idk", "no idea"]);
    const r = await recommendations();
    assert.equal(r.items[0].skill, "sql");
    assert.equal(r.items[0].kind, "fix_weakness");
    assert.equal(r.items[0].priority, 130); // 100 + 0.3 * (100 - 0)
    assert.match(r.items[0].reasons[0], /Weak: 0\/100 across 4 answers in 2 interviews/);
    assert.deepEqual(r.items[0].focusConcepts, ["a missing point"]);
    assert.deepEqual(r.items[0].practice, { mode: "skill_practice", skill: "sql", topic: "SQL", difficulty: "easy" });
    assert.ok(r.excluded.some((e) => e.skill === "system_design" && /Strong \(75\/100\)/.test(e.reason)));
  });

  await check("goals change the plan: an untested focus skill is added, a near interview shortens it", async () => {
    const inFiveDays = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await call("PUT", "/api/prep/profile/goals", { focusSkills: ["docker_devops"], interviewDate: inFiveDays });
    const r = await recommendations();
    const docker = r.items.find((i) => i.skill === "docker_devops");
    assert.ok(docker, "focus skill recommended");
    assert.equal(docker.status, "untested");
    assert.ok(r.daysToInterview <= 5);
    assert.ok(r.items.length <= 3);
    assert.match(r.notes[0], /plan is limited to the top 3/);
  });

  await check("'not relevant' removes a skill from the plan and says so", async () => {
    await call("PUT", "/api/prep/skills/sql/override", { status: "not_relevant" });
    const r = await recommendations();
    assert.equal(r.items.some((i) => i.skill === "sql"), false);
    assert.ok(r.excluded.some((e) => e.skill === "sql" && /not relevant/.test(e.reason)));
    await call("DELETE", "/api/prep/skills/sql/override");
    assert.equal((await recommendations()).items[0].skill, "sql", "clearing the correction restores it");
  });

  await check("another user's evidence never influences the plan", async () => {
    const other = await db.collection("users").insertOne({ firebaseUid: "rec-other", email: "rec-other@example.test", credits: 0 });
    await db.collection("skillevidences").insertMany(
      [0, 1, 2].map((i) => ({
        user: other.insertedId, interview: new mongoose.Types.ObjectId(), questionIndex: i, skill: "react",
        score: 0, difficulty: "medium", quality: "no_answer", evidenceMissing: false, missingConcepts: ["hooks"], occurredAt: new Date(),
      }))
    );
    const r = await recommendations();
    assert.equal(r.items.some((i) => i.skill === "react"), false);
    assert.equal(r.excluded.some((e) => e.skill === "react"), false);
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

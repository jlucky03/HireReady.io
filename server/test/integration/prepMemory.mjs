// Integration test for preparation memory (Phase 4): evaluations become skill
// evidence, the profile follows the memory rules, goals/overrides/rebuild work and
// users only ever see their own data. Requirements: local MongoDB on 127.0.0.1:27017.
// Run from server/:  node test/integration/prepMemory.mjs

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { startHarness } from "./harness.mjs";

const { fake, db, call, check, stop } = await startHarness({ port: 5095 });

const GOOD = [
  "I would put a load balancer in front of stateless API servers so they scale horizontally.",
  "Reads go to a Redis cache with a short TTL and writes invalidate the affected keys.",
  "Messages are written to a partitioned log so each conversation keeps its order.",
  "If a worker crashes the message is redelivered and processing is idempotent.",
  "I would monitor latency percentiles and error rates and alert on the p95.",
];
const evidence = () => db.collection("skillevidences");

const runInterview = async (answers) => {
  const start = await call("POST", "/api/interviews/start", { topic: "System Design", difficulty: "medium" });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const id = String(start.data.interviewId);
  let final;
  for (let i = 0; i < answers.length; i += 1) {
    final = await call("POST", "/api/interviews/submit", { interviewId: id, questionIndex: i, answer: answers[i] });
    assert.ok(final.status < 300, `submit ${i} -> ${final.status}`);
  }
  assert.equal(final.data.status, "completed", JSON.stringify(final.data));
  return id;
};
const skillOf = (profile, key) => profile.skills.find((s) => s.skill === key);

let failed = 1;
try {
  await check("a new user has an empty memory (no invented skills)", async () => {
    const r = await call("GET", "/api/prep/profile");
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.skills, []);
    assert.equal(r.data.goals.targetRole, "");
    assert.equal(r.data.rules.minEvidence, 2);
    assert.equal(r.data.skillCatalog.length, 20, "20 pickable skills (no 'other')");
    assert.deepEqual(r.data.skillCatalog[0], { key: "javascript", name: "JavaScript", category: "programming" });
  });

  let firstId;
  await check("a completed interview writes one evidence row per answer; one bad answer is not 'weak'", async () => {
    fake.evaluationSkillByIndex = { 4: "sql" };
    firstId = await runInterview([...GOOD.slice(0, 4), "idk"]);
    const rows = await evidence().find({ interview: new mongoose.Types.ObjectId(firstId) }).toArray();
    assert.equal(rows.length, 5);
    const profile = (await call("GET", "/api/prep/profile")).data;
    const design = skillOf(profile, "system_design");
    assert.equal(design.status, "strong"); // four answers at 75
    assert.equal(design.level, 75);
    assert.equal(design.evidenceCount, 4);
    assert.equal(design.confidence, 0.67); // 4 / (4 + 2)
    const sql = skillOf(profile, "sql");
    assert.equal(sql.level, 0);
    assert.equal(sql.status, "insufficient_evidence", "a single 0 must not label SQL weak");
    assert.equal(profile.memoryVersion, "memory-v1");
  });

  await check("repeated weak evidence across interviews does label the skill weak, with a trend", async () => {
    fake.evaluationSkillByIndex = { 3: "sql", 4: "sql" };
    await runInterview([...GOOD.slice(0, 3), "idk", "no idea"]);
    const profile = (await call("GET", "/api/prep/profile")).data;
    const sql = skillOf(profile, "sql");
    assert.equal(sql.status, "weak");
    assert.equal(sql.evidenceCount, 3);
    assert.equal(sql.interviewCount, 2);
    assert.equal(sql.trend, "stable"); // 0 then 0
    assert.equal(profile.skills[0].skill, "sql", "weakest skill listed first");
    assert.equal(skillOf(profile, "system_design").trend, "stable");
  });

  await check("the evidence endpoint explains a skill with its own rows only", async () => {
    // Another user's SQL evidence must never appear or count.
    const other = await db.collection("users").insertOne({ firebaseUid: "someone-else", email: "other@example.test", credits: 0 });
    await evidence().insertOne({
      user: other.insertedId, interview: new mongoose.Types.ObjectId(), questionIndex: 0, skill: "sql",
      score: 100, difficulty: "hard", quality: "strong", evidenceMissing: false, occurredAt: new Date(),
    });
    const r = await call("GET", "/api/prep/skills/sql/evidence");
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.evidence.length, 3);
    assert.equal(r.data.state.status, "weak");
    r.data.evidence.forEach((e) => {
      assert.equal(e.score, 0);
      assert.equal(e.weight, 1);
      assert.ok(e.interviewId && e.topic === "System Design");
    });
    assert.equal(skillOf((await call("GET", "/api/prep/profile")).data, "sql").evidenceCount, 3);
    assert.equal((await call("GET", "/api/prep/skills/not-a-skill/evidence")).status, 400);
  });

  await check("goals are validated and saved", async () => {
    const ok = await call("PUT", "/api/prep/profile/goals", {
      targetRole: "Backend Developer", targetCompanies: ["Acme", "Acme", "Globex"],
      interviewDate: "2026-12-15", experienceLevel: "fresher", focusSkills: ["sql", "system_design"],
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.goals.targetRole, "Backend Developer");
    assert.deepEqual(ok.data.goals.targetCompanies, ["Acme", "Globex"], "duplicates removed");
    assert.equal(ok.data.goals.interviewDate.slice(0, 10), "2026-12-15");
    // Partial update keeps the other fields.
    const partial = await call("PUT", "/api/prep/profile/goals", { experienceLevel: "junior" });
    assert.equal(partial.data.goals.targetRole, "Backend Developer");
    for (const bad of [
      { focusSkills: ["quantum"] },
      { targetCompanies: ["a", "b", "c", "d", "e", "f"] },
      { interviewDate: "15/12/2026" },
      { experienceLevel: "wizard" },
      { credits: 999 }, // unknown fields are rejected, not ignored
    ]) {
      assert.equal((await call("PUT", "/api/prep/profile/goals", bad)).status, 400, JSON.stringify(bad));
    }
  });

  await check("a user correction is stored beside the evidence and never overwrites it", async () => {
    const set = await call("PUT", "/api/prep/skills/sql/override", { status: "confident", note: "I use SQL at work" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const sql = skillOf(set.data, "sql");
    assert.equal(sql.status, "weak", "evidence-based status unchanged");
    assert.equal(sql.userOverride.status, "confident");
    assert.equal(sql.userOverride.note, "I use SQL at work");
    // Overrides work for skills with no evidence yet, and replace (not duplicate) earlier ones.
    await call("PUT", "/api/prep/skills/react/override", { status: "not_relevant" });
    const again = await call("PUT", "/api/prep/skills/sql/override", { status: "needs_practice" });
    assert.equal(again.data.overrides.filter((o) => o.skill === "sql").length, 1);
    assert.ok(again.data.overrides.some((o) => o.skill === "react" && o.status === "not_relevant"));
    assert.equal((await call("PUT", "/api/prep/skills/sql/override", { status: "expert" })).status, 400);
    const cleared = await call("DELETE", "/api/prep/skills/sql/override");
    assert.equal(skillOf(cleared.data, "sql").userOverride, null);
  });

  await check("memory is rebuildable: wiped evidence is restored from interviews without duplicates", async () => {
    const devUser = await db.collection("users").findOne({ firebaseUid: /^local-dev-/ });
    await evidence().deleteMany({ user: devUser._id });
    await db.collection("prepprofiles").updateOne({ user: devUser._id }, { $set: { skills: [] } });
    const r = await call("POST", "/api/prep/rebuild");
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.interviewCount, 2);
    assert.equal(r.data.evidenceCount, 10);
    assert.equal(skillOf(r.data.profile, "sql").status, "weak");
    assert.equal(r.data.profile.goals.targetRole, "Backend Developer", "goals survive a rebuild");
    await call("POST", "/api/prep/rebuild");
    assert.equal(await evidence().countDocuments({ user: devUser._id }), 10, "rebuilding twice does not duplicate");
  });

  await check("a failed evaluation writes no evidence; the successful retry writes it", async () => {
    fake.evaluationSkillByIndex = undefined;
    fake.evaluationMode = "missingAlways";
    const start = await call("POST", "/api/interviews/start", { topic: "System Design", difficulty: "medium" });
    const id = String(start.data.interviewId);
    let final;
    for (let i = 0; i < 5; i += 1) final = await call("POST", "/api/interviews/submit", { interviewId: id, questionIndex: i, answer: GOOD[i] });
    assert.equal(final.data.status, "failed");
    const idFilter = { interview: new mongoose.Types.ObjectId(id) };
    assert.equal(await evidence().countDocuments(idFilter), 0, "a failed evaluation writes no evidence");
    fake.evaluationMode = "valid";
    assert.equal((await call("POST", `/api/interviews/${id}/retry-evaluation`)).status, 200);
    assert.equal(await evidence().countDocuments(idFilter), 5);
  });

  await check("older interviews without per-question evaluation add no evidence", async () => {
    const devUser = await db.collection("users").findOne({ firebaseUid: /^local-dev-/ });
    await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Legacy", difficulty: "easy", status: "completed", isFinished: true, score: 90,
      questions: [{ question: "Q?", answer: "old answer" }], createdAt: new Date(), updatedAt: new Date(),
    });
    const r = await call("POST", "/api/prep/rebuild");
    assert.equal(r.data.interviewCount, 3, "the legacy interview is not counted");
    assert.equal(r.data.evidenceCount, 15);
  });

  await check("if saving skill evidence fails, the interview is still scored (memory never breaks grading)", async () => {
    // Make every write to the evidence collection fail with a validator that rejects all documents.
    await evidence().drop();
    await db.createCollection("skillevidences", { validator: { $expr: false } });
    try {
      fake.evaluationSkillByIndex = undefined;
      const id = await runInterview(GOOD);
      const doc = await db.collection("interviews").findOne({ _id: new mongoose.Types.ObjectId(id) });
      assert.equal(doc.status, "completed");
      assert.equal(doc.score, 75);
      assert.equal(await evidence().countDocuments({ interview: doc._id }), 0, "the evidence write really failed");
    } finally {
      await evidence().drop();
    }
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

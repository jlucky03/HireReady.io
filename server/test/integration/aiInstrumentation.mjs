// Integration test for AI instrumentation (Phase 3): every AI call writes one
// metadata-only AiCallLog row with correct status, attempts, tokens and links.
// Requirements: local MongoDB on 127.0.0.1:27017. Uses a fake Groq server (no AI cost).
// Run from server/:  node test/integration/aiInstrumentation.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_DB_URI, startHarness } from "./harness.mjs";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TIMEOUT_MS = 1500; // short LLM timeout so the timeout case runs quickly

const { fake, db, call, check, stop } = await startHarness({
  port: 5097,
  env: { LLM_TIMEOUT_MS: String(TIMEOUT_MS) },
});

const logs = () => db.collection("aicalllogs");
const latestLog = (filter = {}) => logs().find(filter).sort({ createdAt: -1, _id: -1 }).limit(1).next();
// annotateCall() is fire-and-forget, so give it a moment to land.
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const ANSWER = "A meaningful answer about caching and queues.";

let failed = 1;
try {
  const start = await call("POST", "/api/interviews/start", { topic: "System Design", difficulty: "medium" });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const interviewId = String(start.data.interviewId);
  const submit = (questionIndex) =>
    call("POST", "/api/interviews/submit", { interviewId, questionIndex, answer: ANSWER });

  await check("first question: one success row with tokens, prompt version and the interview linked", async () => {
    await settle();
    const row = await latestLog({ feature: "interviewer.first_question" });
    assert.ok(row, "log row exists");
    assert.equal(row.status, "success");
    assert.equal(row.promptVersion, "interviewer-v1.7");
    assert.equal(row.attempts, 1);
    assert.deepEqual([row.promptTokens, row.completionTokens, row.totalTokens], [1, 1, 2]);
    assert.ok(row.latencyMs >= 0);
    assert.equal(String(row.interviewId), interviewId, "linked after the interview was created");
    assert.ok(row.userId, "user referenced");
  });

  await check("a transient provider error is retried once and the call succeeds (attempts = 2)", async () => {
    fake.failNextInterviewer = 1;
    const r = await submit(0);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const row = await latestLog({ feature: "interviewer.follow_up" });
    assert.equal(row.status, "success");
    assert.equal(row.attempts, 2);
    assert.equal(String(row.interviewId), interviewId);
  });

  await check("a persistent provider error is logged as error/server_error with HTTP status", async () => {
    fake.failInterviewer = true;
    const r = await submit(1);
    fake.failInterviewer = false;
    assert.ok(r.status >= 500);
    const row = await latestLog({ feature: "interviewer.follow_up" });
    assert.equal(row.status, "error");
    assert.equal(row.errorType, "server_error");
    assert.equal(row.httpStatus, 503);
    assert.equal(row.attempts, 2);
    assert.equal(row.totalTokens, null);
  });

  await check("a slow provider hits the real timeout, is NOT retried, and is logged as timeout", async () => {
    fake.delayMs = TIMEOUT_MS + 1500;
    const started = Date.now();
    const r = await submit(1);
    const elapsed = Date.now() - started;
    fake.delayMs = 0;
    assert.ok(r.status >= 500);
    assert.ok(elapsed < TIMEOUT_MS + 1200, `request was cancelled at the timeout (took ${elapsed}ms)`);
    const row = await latestLog({ feature: "interviewer.follow_up" });
    assert.equal(row.status, "timeout");
    assert.equal(row.errorType, "timeout");
    assert.equal(row.attempts, 1);
  });

  await check("an unusable reply that triggers the fallback question is marked outcome=fallback", async () => {
    fake.emptyContent = true;
    const r = await submit(1);
    fake.emptyContent = false;
    assert.equal(r.status, 200, JSON.stringify(r.data));
    await settle();
    const row = await latestLog({ feature: "interviewer.follow_up" });
    assert.equal(row.status, "success");
    assert.equal(row.outcome, "fallback");
  });

  await check("the final evaluation is logged and linked to the interview", async () => {
    assert.equal((await submit(2)).status, 200);
    assert.equal((await submit(3)).status, 200);
    const final = await submit(4);
    assert.equal(final.data.status, "completed", JSON.stringify(final.data));
    const row = await latestLog({ feature: "evaluation" });
    assert.equal(row.status, "success");
    assert.equal(row.promptVersion, "evaluation-v2.1");
    assert.equal(String(row.interviewId), interviewId);
  });

  await check("invalid AI JSON (ATS) is marked outcome=invalid_output", async () => {
    const form = new FormData();
    const pdf = "%PDF-1.4\n(Experienced Node.js developer who built Redis caching and RabbitMQ queues)\n%%EOF";
    form.append("resume", new Blob([pdf], { type: "application/pdf" }), "resume.pdf");
    fake.invalidJson = true;
    const res = await fetch("http://127.0.0.1:5097/api/resume/analyze", {
      method: "POST",
      headers: { Authorization: "Bearer dev-test-token-12345" },
      body: form,
    });
    fake.invalidJson = false;
    assert.equal(res.status, 502);
    await settle();
    const row = await latestLog({ feature: "ats" });
    assert.equal(row.promptVersion, "ats-v1");
    assert.equal(row.outcome, "invalid_output");
  });

  await check("log rows contain metadata only: no prompts, questions, answers or resume text", async () => {
    const all = JSON.stringify(await logs().find({}).toArray());
    for (const privateText of ["Fake question", ANSWER, "Experienced Node.js", "INTERVIEW BRIEFING", "You are Alex"]) {
      assert.equal(all.includes(privateText), false, `log must not contain: ${privateText}`);
    }
  });

  await check("usage report runs, summarises per feature and exports CSV", async () => {
    const csvPath = path.join(os.tmpdir(), `ai-calls-${process.pid}.csv`);
    const run = spawnSync(process.execPath, ["scripts/aiUsageReport.js", "--days", "1", "--csv", csvPath], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        MONGO_URI: TEST_DB_URI,
        // Arbitrary test prices (NOT real provider prices) just to exercise the cost path.
        AI_PRICING: JSON.stringify({ "openai/gpt-oss-120b": { inputPer1M: 1, outputPer1M: 1 } }),
      },
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    for (const expected of ["interviewer.follow_up", "interviewer.first_question", "evaluation", "ats", "Per interview"]) {
      assert.ok(run.stdout.includes(expected), `report mentions ${expected}`);
    }
    const csv = fs.readFileSync(csvPath, "utf8").trim().split("\n");
    assert.ok(csv[0].startsWith("createdAt,feature,promptVersion"));
    assert.equal(csv.length - 1, await logs().countDocuments(), "one CSV row per logged call");
    fs.unlinkSync(csvPath);
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

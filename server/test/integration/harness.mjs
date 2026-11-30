// Shared integration-test harness.
//
// Starts the REAL backend (src/server.js) against:
//   - an isolated local MongoDB database (wiped at the start of each run)
//   - a FAKE Groq server on localhost (no real AI calls, no cost; can be slowed or failed)
//   - unreachable RabbitMQ and Redis (forces the fallback paths)

import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import mongoose from "mongoose";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_DB = "mongodb://127.0.0.1:27017/hireready_integration_test";
export const DEV_TOKEN = "dev-test-token-12345";
export const RAZORPAY_TEST_SECRET = "integration-test-secret";

// Safety: only ever wipe a local database whose name ends in "_test".
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[\w-]+_test$/.test(TEST_DB)) {
  throw new Error(`Refusing to run against non-test database: ${TEST_DB}`);
}

const chatCompletion = (content) => ({
  id: "fake", object: "chat.completion", created: 0, model: "fake",
  choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
});

// Fake evaluator reply in the evaluation-v2 format, built from the interview data
// the server sends, so quotes can be real (taken from the answers) or invented.
const fakeEvaluationReply = (payload, fake) => {
  const userMessage = payload.messages?.find((m) => m.role === "user")?.content || "";
  const data = JSON.parse(userMessage.slice(userMessage.indexOf("{")) || "{}");
  let questions = data.questions || [];

  const mode = fake.evaluationMode;
  if (mode === "missingAlways" || (mode === "missingOnce" && !fake.missingOnceUsed)) {
    fake.missingOnceUsed = true;
    questions = questions.slice(0, -1); // leave one question out
  }

  return JSON.stringify({
    questions: questions.map((q) => ({
      index: q.index,
      skill: fake.evaluationSkillByIndex?.[q.index] || fake.evaluationSkill || "system_design",
      quality: "adequate",
      rubric: fake.evaluationRubric || { correctness: 3, understanding: 3, completeness: 3, reasoning: 3, practical: 3 },
      correctConcepts: ["a correct point"],
      incorrectConcepts: [],
      missingConcepts: ["a missing point"],
      evidenceQuotes:
        mode === "fabricated"
          ? ["the candidate never said this sentence"]
          : [String(q.answer || "").split(/\s+/).slice(0, 5).join(" ")],
      explanation: "Fake explanation.",
      improvement: "Fake improvement tip.",
      idealAnswer: "Fake model answer.",
    })),
    summary: "Fake evaluation summary.",
    strengths: ["Fake strength"],
    weaknesses: ["Fake weakness"],
    suggestions: ["Fake suggestion"],
  });
};

const startFakeGroq = (fake) =>
  http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const payload = JSON.parse(body || "{}");
      const isJsonRequest = payload.response_format?.type === "json_object";
      setTimeout(() => {
        const transientFailure = !isJsonRequest && fake.failNextInterviewer > 0;
        if (transientFailure) fake.failNextInterviewer -= 1;
        if (transientFailure || (isJsonRequest && fake.failEvaluation) || (!isJsonRequest && fake.failInterviewer)) {
          res.writeHead(503, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "fake outage" } }));
        }
        let content;
        const isAts = isJsonRequest && /ATS/.test(payload.messages?.[0]?.content || "");
        if (isAts) {
          content = fake.invalidJson
            ? "this is not json"
            : JSON.stringify({ score: 72, summary: "Fake ATS summary.", improvements: ["Fake improvement"] });
        } else if (isJsonRequest) {
          fake.evaluationCalls += 1;
          fake.lastEvaluationPayload = payload;
          content = fake.invalidJson ? "this is not json" : fakeEvaluationReply(payload, fake);
        } else if ((fake.lastInterviewerPayload = payload) && fake.emptyContent) {
          content = "";
        } else {
          fake.questionCounter += 1;
          // fake.nextInterviewerText: one-shot scripted reply (e.g. with a lead-in) for the next turn.
          // fake.interviewerQueue: scripted replies for the next calls, in order (e.g. a repeat, then its regeneration).
          const queued = Array.isArray(fake.interviewerQueue) && fake.interviewerQueue.length ? fake.interviewerQueue.shift() : undefined;
          content =
            queued ??
            fake.nextInterviewerText ??
            // Two distinct numbers keep every default question different for the server's repeat check.
            `Fake question number ${fake.questionCounter}: how would you design component ${1000 + fake.questionCounter} for service ${5000 + fake.questionCounter}?`;
          if (queued === undefined) fake.nextInterviewerText = undefined;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(chatCompletion(content)));
      }, fake.delayMs);
    });
  });

export const TEST_DB_URI = TEST_DB;

export const startHarness = async ({ port, env = {} }) => {
  const fake = {
    delayMs: 0, failInterviewer: false, failNextInterviewer: 0, failEvaluation: false,
    invalidJson: false, emptyContent: false, questionCounter: 0, evaluationCalls: 0,
  };
  const fakeGroq = startFakeGroq(fake);
  await new Promise((r) => fakeGroq.listen(0, "127.0.0.1", r));

  await mongoose.connect(TEST_DB);
  const db = mongoose.connection.db;
  await Promise.all(
    ["users", "interviews", "auditlogs", "payments", "resumeanalyses", "aicalllogs", "prepprofiles", "skillevidences"].map((c) =>
      db.collection(c).deleteMany({})
    )
  );

  const server = spawn(process.execPath, ["src/server.js"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "development",
      ALLOW_LOCAL_UNAUTH: "true",
      DEV_TEST_USER_EMAIL: "",
      MONGO_URI: TEST_DB,
      GROQ_BASE_URL: `http://127.0.0.1:${fakeGroq.address().port}`,
      GROQ_API_KEY: "fake-test-key",
      RABBITMQ_URL: "amqp://127.0.0.1:1",
      REDIS_URL: "redis://127.0.0.1:1",
      TAVILY_API_KEY: "",
      RAZORPAY_KEY_ID: "rzp_test_fake",
      RAZORPAY_KEY_SECRET: RAZORPAY_TEST_SECRET,
      // Same as CI: no Firebase credentials, so real Firebase tokens are rejected (fail closed).
      FIREBASE_SERVICE_ACCOUNT_JSON: "",
      FIREBASE_SERVICE_ACCOUNT_PATH: path.join(SERVER_DIR, "test", "no-such-service-account.json"),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  server.stdout.on("data", (d) => (log.text += d));
  server.stderr.on("data", (d) => (log.text += d));

  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i += 1) {
    try {
      await fetch(`${base}/api/health`);
      break;
    } catch {
      if (i > 60) throw new Error(`Test server did not start.\n${log.text}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  const call = async (method, urlPath, body, headers = {}) => {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push(["PASS", name]);
    } catch (err) {
      results.push(["FAIL", `${name} -> ${err.message}`]);
    }
  };

  const stop = async () => {
    server.kill();
    fakeGroq.close();
    await mongoose.disconnect();
    for (const [verdict, name] of results) console.log(`${verdict}  ${name}`);
    const failed = results.filter(([v]) => v === "FAIL").length;
    console.log(`\n${results.length - failed}/${results.length} integration checks passed`);
    if (failed) console.log("\n--- server log (tail) ---\n" + log.text.split("\n").slice(-30).join("\n"));
    return failed;
  };

  return { fake, db, call, check, stop, log };
};

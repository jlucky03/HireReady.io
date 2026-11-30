// Integration test for credits, payments, admin and sign-in safety (Phase 1C).
// Requirements: local MongoDB on 127.0.0.1:27017. Uses a fake Groq server (no AI cost).
// Run from server/:  node test/integration/securityCredits.mjs

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { RAZORPAY_TEST_SECRET, startHarness } from "./harness.mjs";

const { fake, db, call, check, stop, log } = await startHarness({ port: 5098 });

const users = () => db.collection("users");
const setCredits = (credits) => users().updateOne({}, { $set: { credits } });
const getCredits = async () => (await users().findOne({ firebaseUid: /^local-dev-/ })).credits;
const countInterviews = () => db.collection("interviews").countDocuments();
const startInterview = () => call("POST", "/api/interviews/start", { topic: "Node.js", difficulty: "easy" });

// Not a valid PDF on purpose: the controller's text fallback extracts the "(...)" text.
const resumeUpload = () => {
  const form = new FormData();
  const pdf = "%PDF-1.4\n(Experienced Node.js developer who built Redis caching and RabbitMQ queues)\n%%EOF";
  form.append("resume", new Blob([pdf], { type: "application/pdf" }), "resume.pdf");
  return form;
};
const analyzeResume = () =>
  fetch("http://127.0.0.1:5098/api/resume/analyze", {
    method: "POST",
    headers: { Authorization: "Bearer dev-test-token-12345" },
    body: resumeUpload(),
  }).then(async (res) => ({ status: res.status, data: await res.json().catch(() => ({})) }));

const razorpaySignature = (orderId, paymentId) =>
  crypto.createHmac("sha256", RAZORPAY_TEST_SECRET).update(`${orderId}|${paymentId}`).digest("hex");

let failed = 1;
try {
  // First authenticated call creates the dev user in the test database.
  await call("GET", "/api/auth/me");
  const devUser = await users().findOne({});

  await check("two parallel interview starts with credits for ONE: one succeeds, one gets 402", async () => {
    await setCredits(3);
    const before = await countInterviews();
    fake.delayMs = 300;
    const [a, b] = await Promise.all([startInterview(), startInterview()]);
    fake.delayMs = 0;
    assert.deepEqual([a.status, b.status].sort(), [200, 402]);
    assert.equal(await getCredits(), 0, "credits never go negative / double-spent");
    assert.equal(await countInterviews(), before + 1, "the unpaid interview was removed");
  });

  await check("AI failure at interview start costs nothing and creates nothing", async () => {
    await setCredits(10);
    const before = await countInterviews();
    fake.failInterviewer = true;
    const r = await startInterview();
    fake.failInterviewer = false;
    assert.ok(r.status >= 500, `expected 5xx, got ${r.status}`);
    assert.equal(await getCredits(), 10);
    assert.equal(await countInterviews(), before);
  });

  await check("not enough credits: rejected before any AI call", async () => {
    await setCredits(2);
    const calls = fake.questionCounter;
    const r = await startInterview();
    assert.equal(r.status, 402);
    assert.equal(fake.questionCounter, calls, "no AI call was made");
  });

  await check("ATS: invalid AI output is an error, not a made-up score, and is not charged", async () => {
    await setCredits(5);
    fake.invalidJson = true;
    const r = await analyzeResume();
    fake.invalidJson = false;
    assert.equal(r.status, 502, JSON.stringify(r.data));
    assert.equal(await getCredits(), 5);
    assert.equal(await db.collection("resumeanalyses").countDocuments(), 0);
  });

  await check("ATS: a successful scan charges exactly 1 credit", async () => {
    await setCredits(5);
    const r = await analyzeResume();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.remainingCredits, 4);
    assert.equal(await getCredits(), 4);
  });

  await check("ATS: two parallel scans with ONE credit -> one result, one 402", async () => {
    await setCredits(1);
    fake.delayMs = 300;
    const [a, b] = await Promise.all([analyzeResume(), analyzeResume()]);
    fake.delayMs = 0;
    assert.deepEqual([a.status, b.status].sort(), [200, 402]);
    assert.equal(await getCredits(), 0);
  });

  await check("payment: a wrong signature is rejected and adds nothing", async () => {
    await setCredits(0);
    await db.collection("payments").insertOne({
      user: devUser._id, razorpayOrderId: "order_bad", amount: 9900, credits: 10, status: "created",
      createdAt: new Date(), updatedAt: new Date(),
    });
    const r = await call("POST", "/api/payments/verify", {
      razorpay_order_id: "order_bad", razorpay_payment_id: "pay_bad", razorpay_signature: "0".repeat(64),
    });
    assert.equal(r.status, 400);
    assert.equal(await getCredits(), 0);
  });

  await check("payment: two simultaneous verifications add credits exactly once", async () => {
    await setCredits(0);
    await db.collection("payments").insertOne({
      user: devUser._id, razorpayOrderId: "order_1", amount: 9900, credits: 10, status: "created",
      createdAt: new Date(), updatedAt: new Date(),
    });
    const body = {
      razorpay_order_id: "order_1", razorpay_payment_id: "pay_1",
      razorpay_signature: razorpaySignature("order_1", "pay_1"),
    };
    const [a, b] = await Promise.all([call("POST", "/api/payments/verify", body), call("POST", "/api/payments/verify", body)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(await getCredits(), 10, "credited once, not twice");
    const again = await call("POST", "/api/payments/verify", body);
    assert.equal(again.status, 200);
    assert.equal(await getCredits(), 10, "a later repeat adds nothing");
  });

  await check("payment: a stale 'processing' lock (crash) completes once on retry", async () => {
    await setCredits(0);
    const old = new Date(Date.now() - 10 * 60 * 1000);
    await db.collection("payments").insertOne({
      user: devUser._id, razorpayOrderId: "order_stale", amount: 9900, credits: 10, status: "processing",
      processingAt: old, createdAt: old, updatedAt: old,
    });
    const body = {
      razorpay_order_id: "order_stale", razorpay_payment_id: "pay_stale",
      razorpay_signature: razorpaySignature("order_stale", "pay_stale"),
    };
    assert.equal((await call("POST", "/api/payments/verify", body)).status, 200);
    assert.equal((await call("POST", "/api/payments/verify", body)).status, 200);
    assert.equal(await getCredits(), 10);
    const payment = await db.collection("payments").findOne({ razorpayOrderId: "order_stale" });
    assert.equal(payment.status, "paid");
  });

  await check("firebase-login: an invalid token gets a clear 401 and creates no user", async () => {
    const before = await users().countDocuments();
    const r = await call("POST", "/api/auth/firebase-login", { token: "not-a-real-firebase-token" });
    assert.equal(r.status, 401);
    assert.match(r.data.message, /could not be verified/i);
    assert.equal(await users().countDocuments(), before);
  });

  await check("without Firebase credentials the server fails closed: real-looking tokens get 401", async () => {
    const r = await call("GET", "/api/prep/profile", undefined, { Authorization: "Bearer eyJhbGciOiJSUzI1NiJ9.e30.c2lnbmF0dXJl" });
    assert.equal(r.status, 401);
  });

  await check("admin endpoints are forbidden for normal users (403)", async () => {
    await users().updateOne({ _id: devUser._id }, { $set: { role: "user" } });
    assert.equal((await call("GET", "/api/admin/overview")).status, 403);
  });

  await check("admin credit edits: decimals and huge values rejected; valid edit audited with reason", async () => {
    await users().updateOne({ _id: devUser._id }, { $set: { role: "admin" } });
    const target = await users().insertOne({ firebaseUid: "target-user", email: "target@example.test", role: "user", credits: 1 });
    const url = `/api/admin/users/${target.insertedId}/credits`;
    assert.equal((await call("PATCH", url, { credits: 5.5 })).status, 400);
    assert.equal((await call("PATCH", url, { credits: 20000 })).status, 400);
    const ok = await call("PATCH", url, { credits: 7, reason: "support refund" });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const audit = await db.collection("auditlogs").findOne({ action: "ADMIN_UPDATE_USER_CREDITS" });
    assert.equal(audit.metadata.reason, "support refund");
    assert.equal(audit.metadata.previousCredits, 1);
  });

  await check("admin search treats regex characters literally (no slow/injected patterns)", async () => {
    const started = Date.now();
    const r = await call("GET", `/api/admin/users?search=${encodeURIComponent("(a+)+$")}`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data));
    assert.equal(r.data.length, 0);
    assert.ok(Date.now() - started < 2000);
  });

  await check("with Redis down, requests do not hang (rate limiter bypassed, cache skipped)", async () => {
    const started = Date.now();
    const r = await call("GET", "/api/interviews/history");
    assert.equal(r.status, 200);
    assert.ok(Date.now() - started < 1500, `took ${Date.now() - started}ms`);
  });

  await check("with RabbitMQ down, the server keeps retrying in the background", async () => {
    assert.match(log.text, /RabbitMQ unavailable\. Retrying in/);
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

// Run from server/:  node --test test/aiUsage.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import Groq from "groq-sdk";
import { callCostUsd, parsePricing, percentile, summarizeAiCalls } from "../src/services/aiUsageStats.js";
import { classifyError, isRetryable } from "../src/services/llmClient.js";

test("percentile uses nearest rank and ignores non-numbers", () => {
  const values = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  assert.equal(percentile(values, 50), 500);
  assert.equal(percentile(values, 95), 1000);
  assert.equal(percentile([42], 95), 42);
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([300, null, 100, undefined, 200], 50), 200);
});

test("pricing comes only from configuration; bad config means no cost", () => {
  assert.deepEqual(parsePricing(undefined), {});
  assert.deepEqual(parsePricing("not json"), {});
  const pricing = parsePricing('{"m1":{"inputPer1M":1,"outputPer1M":2}}');
  // 1,000,000 input tokens at $1/M + 500,000 output tokens at $2/M = $2
  assert.equal(callCostUsd({ model: "m1", promptTokens: 1_000_000, completionTokens: 500_000 }, pricing), 2);
  assert.equal(callCostUsd({ model: "unknown", promptTokens: 10, completionTokens: 10 }, pricing), null);
  assert.equal(callCostUsd({ model: "m1", promptTokens: null, completionTokens: 10 }, pricing), null);
});

test("summary: per-feature rates, latency percentiles and per-interview cost", () => {
  const pricing = { m1: { inputPer1M: 1, outputPer1M: 1 } };
  const call = (feature, extra) => ({
    feature, model: "m1", status: "success", outcome: "ok", attempts: 1,
    latencyMs: 1000, promptTokens: 100, completionTokens: 50, totalTokens: 150, interviewId: "i1", ...extra,
  });
  const calls = [
    call("interviewer.follow_up", { latencyMs: 800 }),
    call("interviewer.follow_up", { latencyMs: 1200, outcome: "fallback" }),
    call("interviewer.follow_up", { status: "timeout", latencyMs: 25000, promptTokens: null, completionTokens: null, totalTokens: null }),
    call("evaluation", { latencyMs: 3000, totalTokens: 1000, promptTokens: 900, completionTokens: 100, attempts: 2 }),
    call("ats", { interviewId: null }),
  ];
  const summary = summarizeAiCalls(calls, pricing);

  const follow = summary.byFeature.find((f) => f.feature === "interviewer.follow_up");
  assert.equal(follow.calls, 3);
  assert.equal(follow.successRate, 0.6667);
  assert.equal(follow.timeoutRate, 0.3333);
  assert.equal(follow.fallbackRate, 0.3333);
  assert.equal(follow.latencyP50Ms, 1200);
  assert.equal(follow.latencyP95Ms, 25000);
  assert.equal(follow.pricedCalls, 2, "the timed-out call has no tokens, so no cost");

  const evaluation = summary.byFeature.find((f) => f.feature === "evaluation");
  assert.equal(evaluation.retriedCalls, 1);

  // Interview i1 has 4 linked calls; the ATS call has no interview.
  assert.equal(summary.perInterview.interviews, 1);
  assert.equal(summary.perInterview.avgCalls, 4);
  assert.equal(summary.perInterview.avgTotalTokens, 150 + 150 + 0 + 1000);
  assert.equal(summary.perInterview.avgEvaluationTokens, 1000);
  // One call lacks token data, so the full-interview cost is unknown (not guessed).
  assert.equal(summary.perInterview.avgCostUsd, null);
  assert.equal(summary.perInterview.avgEvaluationCostUsd, 0.001); // (900 + 100) / 1M
});

test("summary of no calls does not crash", () => {
  const summary = summarizeAiCalls([], {});
  assert.equal(summary.overall.calls, 0);
  assert.equal(summary.overall.latencyP95Ms, null);
  assert.equal(summary.perInterview.interviews, 0);
});

test("error classification and retry policy", () => {
  assert.equal(classifyError({ status: 429 }), "rate_limited");
  assert.equal(classifyError({ status: 503 }), "server_error");
  assert.equal(classifyError({ status: 400 }), "client_error");
  assert.equal(classifyError(new Groq.APIUserAbortError()), "timeout");
  assert.equal(classifyError({ name: "AbortError" }), "timeout");
  assert.equal(classifyError({ errorType: "config_error" }), "config_error");
  assert.equal(classifyError(new Error("socket hang up")), "network_error");

  assert.equal(isRetryable("rate_limited"), true);
  assert.equal(isRetryable("server_error"), true);
  assert.equal(isRetryable("network_error"), true);
  assert.equal(isRetryable("timeout"), false, "timeouts are not retried");
  assert.equal(isRetryable("client_error"), false);
  assert.equal(isRetryable("config_error"), false);
});

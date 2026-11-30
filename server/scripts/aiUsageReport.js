// AI usage report: latency, failures, tokens and (optionally) cost.
//
//   npm run ai:report                      last 7 days
//   npm run ai:report -- --days 30
//   npm run ai:report -- --days 7 --csv ai-calls.csv   also export raw rows (ids only, no content)
//
// Cost appears only if AI_PRICING is set (USD per 1M tokens, from the provider's pricing page), e.g.
//   AI_PRICING={"openai/gpt-oss-120b":{"inputPer1M":0.00,"outputPer1M":0.00}}

import dotenv from "dotenv";
dotenv.config();

import fs from "node:fs";
import mongoose from "mongoose";
import AiCallLog from "../src/models/AiCallLog.js";
import { parsePricing, summarizeAiCalls } from "../src/services/aiUsageStats.js";

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const days = Number(argValue("--days")) || 7;
const csvPath = argValue("--csv");
const MONGO_URI =
  process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/HireReady";

const CSV_FIELDS = [
  "createdAt", "feature", "promptVersion", "model", "status", "errorType", "httpStatus",
  "outcome", "attempts", "latencyMs", "promptTokens", "completionTokens", "totalTokens",
  "interviewId", "userId",
];

const toCsv = (rows) => {
  const escape = (value) => {
    const text = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [CSV_FIELDS.join(","), ...rows.map((row) => CSV_FIELDS.map((f) => escape(row[f])).join(","))].join("\n");
};

const fmt = (value, suffix = "") => (value == null ? "-" : `${value}${suffix}`);
const pct = (value) => (value == null ? "-" : `${(value * 100).toFixed(1)}%`);

const main = async () => {
  await mongoose.connect(MONGO_URI);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const calls = await AiCallLog.find({ createdAt: { $gte: since } }).lean();
  const pricing = parsePricing(process.env.AI_PRICING);
  const summary = summarizeAiCalls(calls, pricing);

  console.log(`\nAI usage — last ${days} day(s), ${calls.length} call(s)\n`);
  console.table(
    summary.byFeature.map((f) => ({
      feature: f.feature,
      calls: f.calls,
      success: pct(f.successRate),
      timeout: pct(f.timeoutRate),
      error: pct(f.errorRate),
      fallback: pct(f.fallbackRate),
      invalid: pct(f.invalidOutputRate),
      retried: f.retriedCalls,
      p50ms: fmt(f.latencyP50Ms),
      p95ms: fmt(f.latencyP95Ms),
      avgTokens: fmt(f.avgTotalTokens),
      costUsd: fmt(f.costUsd),
    }))
  );

  const o = summary.overall;
  const p = summary.perInterview;
  console.log(`Overall: success ${pct(o.successRate)}, p50 ${fmt(o.latencyP50Ms, "ms")}, p95 ${fmt(o.latencyP95Ms, "ms")}, tokens ${o.totalTokens}`);
  console.log(`Per interview (${p.interviews}): avg ${fmt(p.avgCalls)} calls, ${fmt(p.avgTotalTokens)} tokens (report: ${fmt(p.avgEvaluationTokens)}), cost ${fmt(p.avgCostUsd, " USD")} (report: ${fmt(p.avgEvaluationCostUsd, " USD")})`);
  if (!Object.keys(pricing).length) {
    console.log("Cost: not configured. Set AI_PRICING from the provider's current pricing page to estimate cost.");
  }

  if (csvPath) {
    fs.writeFileSync(csvPath, toCsv(calls));
    console.log(`\nRaw rows exported to ${csvPath}`);
  }

  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error("AI usage report failed:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

// Learning-loop report across all users (data for experiment E3: does following
// the practice plan help?). Prints aggregate numbers only: no names or emails.
//
//   npm run learning:report
//   npm run learning:report -- --csv practice-sessions.csv   one row per practice session (ids only)

import dotenv from "dotenv";
dotenv.config();

import fs from "node:fs";
import mongoose from "mongoose";
import Interview from "../src/models/Interview.js";
import { computeLearningLoopForUser } from "../src/services/prepMemory.js";

const args = process.argv.slice(2);
const csvIndex = args.indexOf("--csv");
const csvPath = csvIndex >= 0 ? args[csvIndex + 1] : undefined;
const MONGO_URI =
  process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/HireReady";

const CSV_FIELDS = [
  "userId", "interviewId", "skill", "practisedAt", "fromPlan", "planRank", "planKind",
  "baselineLevel", "baselineSource", "sessionScore", "retestScore", "retestDaysAfter", "delta", "outcome",
];

const escape = (value) => {
  const text = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const summarize = (rows) => {
  const measured = rows.filter((r) => r.delta !== null);
  const count = (o) => measured.filter((r) => r.outcome === o).length;
  return {
    sessions: rows.length,
    measured: measured.length,
    improved: count("improved"),
    no_change: count("no_change"),
    declined: count("declined"),
    mean_change: measured.length ? Math.round((measured.reduce((s, r) => s + r.delta, 0) / measured.length) * 10) / 10 : "-",
  };
};

const main = async () => {
  await mongoose.connect(MONGO_URI);
  const userIds = await Interview.distinct("user", { mode: "skill_practice", status: "completed" });

  const rows = [];
  for (const userId of userIds) {
    const loop = await computeLearningLoopForUser(userId);
    for (const p of loop.practices) rows.push({ userId: String(userId), ...p });
  }

  console.log(`\nLearning loop: ${rows.length} practice session(s) from ${userIds.length} user(s)\n`);
  console.table({
    all: summarize(rows),
    from_plan: summarize(rows.filter((r) => r.fromPlan)),
    not_from_plan: summarize(rows.filter((r) => !r.fromPlan)),
  });
  console.log("Note: observational data. Retest gains on weak skills partly reflect regression to the mean.");

  if (csvPath) {
    const lines = rows.map((r) =>
      [
        r.userId, r.interviewId, r.skill, r.practisedAt, r.fromPlan, r.planRank, r.planKind,
        r.baseline?.level, r.baseline?.source, r.sessionScore, r.retest?.score, r.retest?.daysAfter, r.delta, r.outcome,
      ].map(escape).join(",")
    );
    fs.writeFileSync(csvPath, [CSV_FIELDS.join(","), ...lines].join("\n"));
    console.log(`CSV written: ${csvPath} (${rows.length} rows)`);
  }
  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error("Learning-loop report failed:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

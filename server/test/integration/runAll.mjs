// Runs every integration suite one after another and prints a summary table.
//   npm run test:integration                    all suites
//   npm run test:integration -- --json out.json also save the summary (for the project report)
// Exit code is non-zero if any suite fails. Requirements: MongoDB on 127.0.0.1:27017.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(DIR, "../..");

// Order matters only for readability; each suite wipes the test database itself.
const SUITES = [
  ["sessionIntegrity", "Interview session lifecycle, idempotent submits, pause/resume"],
  ["securityCredits", "Auth, admin, payments and atomic credits"],
  ["aiInstrumentation", "AI call logging, retries, timeouts, usage report"],
  ["evaluationEngine", "Evidence-based evaluation (rubric, quotes, scoring)"],
  ["prepMemory", "Skill evidence and preparation memory"],
  ["recommendations", "Personalised practice plan"],
  ["adaptiveEngine", "Adaptive question decisions"],
  ["interviewModes", "Interview modes (standard, quick, skill practice, resume)"],
  ["learningLoop", "Learning loop: baseline, practice, retest"],
];

const jsonIndex = process.argv.indexOf("--json");
const jsonPath = jsonIndex >= 0 ? process.argv[jsonIndex + 1] : null;

const runSuite = (name) =>
  new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(DIR, `${name}.mjs`)], { cwd: SERVER_DIR, env: process.env });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => {
      const match = output.match(/(\d+)\/(\d+) integration checks passed/);
      resolve({
        name,
        passed: match ? Number(match[1]) : 0,
        total: match ? Number(match[2]) : 0,
        ok: code === 0 && Boolean(match) && match[1] === match[2],
        seconds: Math.round((Date.now() - started) / 100) / 10,
        output,
      });
    });
  });

const results = [];
for (const [name, description] of SUITES) {
  process.stdout.write(`Running ${name}... `);
  const result = { ...(await runSuite(name)), description };
  results.push(result);
  console.log(result.ok ? `ok (${result.passed}/${result.total}, ${result.seconds}s)` : "FAILED");
  if (!result.ok) {
    // Show the failing checks (and the server log tail the harness prints) for this suite only.
    console.log(result.output.split("\n").filter((l) => !l.startsWith("PASS")).slice(-40).join("\n"));
  }
}

const totals = results.reduce((t, r) => ({ passed: t.passed + r.passed, total: t.total + r.total }), { passed: 0, total: 0 });
console.log("");
console.table(results.map((r) => ({ suite: r.name, checks: `${r.passed}/${r.total}`, seconds: r.seconds, result: r.ok ? "pass" : "FAIL" })));
console.log(`\n${totals.passed}/${totals.total} integration checks passed in ${results.length} suites.`);

if (jsonPath) {
  fs.writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        node: process.version,
        totals,
        suites: results.map(({ name, description, passed, total, ok, seconds }) => ({ name, description, passed, total, ok, seconds })),
      },
      null,
      2
    )
  );
  console.log(`Summary written to ${jsonPath}`);
}

process.exit(results.every((r) => r.ok) ? 0 : 1);

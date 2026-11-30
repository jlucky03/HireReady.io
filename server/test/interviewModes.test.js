import test from "node:test";
import assert from "node:assert/strict";
import { INTERVIEW_MODES, modePromptLines, resolveInterviewMode } from "../src/services/interviewModes.js";
import { startInterviewSchema } from "../src/validators/interviewValidator.js";

const body = (extra) => ({ body: { topic: "MERN Stack", difficulty: "medium", ...extra } });

test("modes resolve to the right topic, skill and question count", () => {
  assert.deepEqual(resolveInterviewMode({ topic: "MERN Stack" }), { mode: "standard", topic: "MERN Stack", skill: "", totalQuestions: 5 });
  assert.equal(resolveInterviewMode({ mode: "quick", topic: "MERN Stack" }).totalQuestions, 3);
  // Skill practice: the topic is the skill's own name, whatever the client sent.
  assert.deepEqual(resolveInterviewMode({ mode: "skill_practice", skill: "sql", topic: "ignore this" }), {
    mode: "skill_practice", topic: "SQL", skill: "sql", totalQuestions: 5,
  });
  assert.throws(() => resolveInterviewMode({ mode: "skill_practice", skill: "other", topic: "x" }), /valid skill/);
  // Resume payload always wins over a requested mode.
  assert.equal(resolveInterviewMode({ mode: "quick", isResume: true, topic: "r" }).mode, "resume");
  // Unknown modes fall back to standard (the validator rejects them earlier anyway).
  assert.equal(resolveInterviewMode({ mode: "weird", topic: "x" }).mode, "standard");
});

test("the start validator accepts the modes and enforces a skill for skill practice", () => {
  assert.equal(startInterviewSchema.safeParse(body({})).success, true);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "quick" })).success, true);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "skill_practice", skill: "sql" })).success, true);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "resume" })).success, true, "older clients send it");
  assert.equal(startInterviewSchema.safeParse(body({ mode: "skill_practice" })).success, false);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "skill_practice", skill: "other" })).success, false);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "skill_practice", skill: "quantum" })).success, false);
  assert.equal(startInterviewSchema.safeParse(body({ mode: "marathon" })).success, false);
});

test("mode prompt lines exist for quick and skill practice only", () => {
  assert.match(modePromptLines({ mode: "quick", totalQuestions: 3 })[0], /short warm-up of 3 questions/);
  assert.match(modePromptLines({ mode: "skill_practice" })[0], /targeted practice on one skill/);
  assert.deepEqual(modePromptLines({ mode: "standard" }), []);
  assert.deepEqual(modePromptLines({ mode: "resume" }), []);
  assert.deepEqual(Object.keys(INTERVIEW_MODES), ["standard", "quick", "skill_practice", "resume"]);
});

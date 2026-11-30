import test from "node:test";
import assert from "node:assert/strict";
import { QUESTION_HISTORY_RULES, buildHistoryFilter, selectHistoryQuestions } from "../src/services/questionHistory.js";
import { findNearDuplicate } from "../src/services/questionHistory.js";

test("history filter: same candidate and matching context only, current interview excluded", () => {
  const resume = buildHistoryFilter({ user: "u1", mode: "resume", topic: "Personal Resume Screen", excludeId: "i9" });
  assert.deepEqual(resume, { user: "u1", "questions.0": { $exists: true }, _id: { $ne: "i9" }, mode: "resume" });

  const practice = buildHistoryFilter({ user: "u1", mode: "skill_practice", topic: "SQL", skill: "sql" });
  assert.equal(practice.$or[0].skill, "sql");
  assert.ok(practice.$or[1].topic.test("sql"), "same-named standard interviews count too");

  const standard = buildHistoryFilter({ user: "u1", mode: "quick", topic: "System Design" });
  assert.deepEqual(standard.mode, { $ne: "resume" });
  assert.ok(standard.topic.test("system design"));
  assert.equal(standard.topic.test("System Design Basics"), false, "exact topic, not a prefix");
  // Special characters in topics are escaped.
  assert.ok(buildHistoryFilter({ user: "u1", mode: "standard", topic: "C++ (STL)" }).topic.test("c++ (stl)"));
});

test("selection: weakly answered questions first, duplicates removed, compact, questions only", () => {
  const interviews = [
    {
      questions: [
        { question: "How would you index the orders table?", answer: "PRIVATE ANSWER", evaluation: { score: 80, quality: "adequate" } },
        { question: "What does a transaction guarantee?", answer: "x", evaluation: { score: 20, quality: "vague" } },
      ],
    },
    {
      questions: [
        { question: "how would you INDEX the orders table", evaluation: { score: 30, quality: "partial" } }, // duplicate wording
        { question: `Explain ${"replication ".repeat(40)}`, evaluation: { quality: "strong", score: 90 } },
        { question: "Q without evaluation?" },
      ],
    },
  ];
  const picked = selectHistoryQuestions(interviews);
  assert.deepEqual(picked.map((q) => q.weak), [true, false, false, false]);
  assert.equal(picked[0].question, "What does a transaction guarantee?");
  assert.equal(picked.filter((q) => /index the orders table/i.test(q.question)).length, 1);
  assert.ok(picked.every((q) => q.question.length <= QUESTION_HISTORY_RULES.maxQuestionChars));
  assert.equal(JSON.stringify(picked).includes("PRIVATE ANSWER"), false, "earlier answers are never passed on");

  const many = [{ questions: Array.from({ length: 20 }, (_, i) => ({ question: `Question number ${i}?` })) }];
  assert.equal(selectHistoryQuestions(many).length, QUESTION_HISTORY_RULES.maxQuestions);
  assert.deepEqual(selectHistoryQuestions([]), []);
});

// ── v1.6: repeat detection and skill-practice history ──

test("repeat check: exact duplicates are caught (case, punctuation and lead-in ignored)", () => {
  const earlier = ["How would you design a composite index for category and price?"];
  assert.equal(findNearDuplicate("how would you design a composite index for category and price", earlier), earlier[0]);
  assert.equal(findNearDuplicate("Okay. How would you design a composite index for category and price?", earlier), earlier[0]);
});

test("repeat check: the two real v1.5 near-verbatim repeats are caught", () => {
  assert.ok(
    findNearDuplicate(
      "Now let's talk about idempotency. How did you prevent a duplicate interview evaluation or credit deduction when the fallback runs and the queued job later gets processed?",
      ["Moving on, how did you prevent a duplicate interview evaluation or credit deduction when the fallback runs and the queued job later gets processed?"]
    )
  );
  assert.ok(
    findNearDuplicate(
      "Switching to payments, how did you coordinate the Razorpay transaction with the credit deduction to maintain consistency if either side failed?",
      ["Switching to payments, how did you ensure the credit deduction and Razorpay transaction stay consistent if one part fails?"]
    )
  );
});

test("repeat check: related questions with a genuinely different angle are NOT blocked", () => {
  const pairs = [
    ["How did you prevent duplicate credit deduction when a Razorpay webhook is retried?", "How did you reconcile Razorpay payments that succeeded but never reached your server?"],
    ["How does Redis eviction behave under memory pressure?", "How did you choose Redis TTLs for cached ATS results?"],
    ["When creating a composite index for category and price, which column would you place first?", "How would you design a composite index to efficiently support queries that filter by category and then order results by price?"],
    ["Why would you choose repeatable read instead of serializable for these transfers?", "How would you prevent write skew between two transfers under repeatable read?"],
  ];
  for (const [question, earlier] of pairs) assert.equal(findNearDuplicate(question, [earlier]), "", question);
  assert.equal(findNearDuplicate("Anything new?", []), "", "no history, nothing to compare");
});

test("skill practice: history includes graded questions on the skill from any mode, weakest first", () => {
  const filter = buildHistoryFilter({ user: "u1", mode: "skill_practice", topic: "DBMS concepts", skill: "dbms" });
  assert.deepEqual(filter.$or[2], { "questions.evaluation.skill": "dbms" });
  const interviews = [
    { // a normal interview with a DBMS question and an unrelated one
      topic: "Databases and indexing",
      questions: [
        { question: "Which factors decide what to index?", evaluation: { skill: "dbms", score: 10, quality: "vague" } },
        { question: "How would you design a composite index for category and price?", evaluation: { skill: "dbms", score: 0, quality: "no_answer" } },
        { question: "How does the React render cycle work?", evaluation: { skill: "react", score: 0, quality: "no_answer" } },
      ],
    },
  ];
  const picked = selectHistoryQuestions(interviews, QUESTION_HISTORY_RULES, { skill: "dbms" });
  assert.deepEqual(picked.map((q) => q.question), [
    "How would you design a composite index for category and price?", // score 0 before score 10
    "Which factors decide what to index?",
  ]);
  assert.ok(picked.every((q) => q.weak));
});

test("skill practice: an earlier interview whose topic is the skill's name counts even if a question was tagged differently", () => {
  const interviews = [{ topic: "SQL", questions: [{ question: "What does a LEFT JOIN return?", evaluation: { skill: "dbms", score: 20, quality: "vague" } }] }];
  assert.equal(selectHistoryQuestions(interviews, QUESTION_HISTORY_RULES, { skill: "sql", topic: "SQL" }).length, 1);
  assert.equal(selectHistoryQuestions(interviews, QUESTION_HISTORY_RULES, { skill: "sql", topic: "" }).length, 0);
});

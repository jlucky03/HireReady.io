import test from "node:test";
import assert from "node:assert/strict";
import {
  ADAPTIVE_ENGINE_VERSION,
  buildOpeningDecision,
  classifyAnswer,
  cleanTargetConcepts,
  finalizeTurnDecision,
  guidanceFor,
  planNextTurn,
  questionMentionsConcept,
  skillForTopic,
} from "../src/services/adaptiveEngine.js";
import { buildInterviewerMessages } from "../src/services/interviewerPrompt.js";
import { followUpsOnCurrentSubject, openingGuidanceFor, finalizeOpeningDecision, rankWeakConcepts, startsNewSubject } from "../src/services/adaptiveEngine.js";

const SHORT_CORRECT = "A closure captures variables from its enclosing scope.";
const LONG_WRONG =
  "Redis is persistent by default so even if the server restarts all the cached data will still be there, which is why in my project we used Redis as the main database and did not need MongoDB for sessions or orders.";
const MEMORY = { skill: "caching", targetConcepts: ["cache invalidation", "eviction policies"] };

const turn = (answers, extra = {}) => ({
  totalQuestions: 5,
  questions: answers.map((answer, i) => ({ question: `Q${i + 1}?`, answer })),
  adaptiveDecisions: [{ questionIndex: 0, action: "opening" }],
  ...extra,
});

test("answers are still described (for records), including explicit 'I don't know' phrases", () => {
  assert.equal(classifyAnswer(""), "no_answer");
  assert.equal(classifyAnswer("idk"), "dont_know");
  assert.equal(classifyAnswer("Honestly I don't know this one."), "dont_know");
  assert.equal(classifyAnswer("No clue, sorry"), "dont_know");
  assert.equal(classifyAnswer("skip"), "dont_know");
  assert.equal(classifyAnswer(SHORT_CORRECT), "brief");
  assert.equal(classifyAnswer(LONG_WRONG), "detailed");
  assert.equal(classifyAnswer(`I'm not sure about the exact syntax, but ${LONG_WRONG}`), "detailed");
});

test("a short but correct answer is NOT probed because of its length", () => {
  const plan = planNextTurn(turn([SHORT_CORRECT]));
  assert.equal(plan.decision, null);
  assert.equal(plan.guidance, "", "no server steering: the model judges the answer");
  assert.equal(plan.signal, "brief", "the length is still recorded as a description");
  assert.equal(finalizeTurnDecision(plan, "Okay. How would you use a closure to build a counter?"), null);
});

test("a long but wrong answer is NOT blindly deepened because of its length", () => {
  const plan = planNextTurn(turn([LONG_WRONG]));
  assert.equal(plan.decision, null);
  assert.equal(plan.guidance, "");
  assert.doesNotMatch(buildInterviewerMessages({ topic: "Caching", difficulty: "medium", totalQuestions: 5, questions: turn([LONG_WRONG]).questions }, { adaptiveGuidance: plan.guidance }).at(-1).content, /deeper/);
});

test("explicit 'I don't know' still steers: simplify once, then switch area", () => {
  const first = planNextTurn(turn(["I don't know"]));
  assert.equal(first.decision.action, "simplify");
  assert.equal(first.decision.questionIndex, 1);
  assert.equal(first.decision.engineVersion, ADAPTIVE_ENGINE_VERSION);
  assert.match(first.guidance, /simpler, more foundational/);
  const second = planNextTurn(turn(["I don't know", "no idea"]));
  assert.equal(second.decision.action, "switch_area");
  assert.match(second.decision.reason, /Two answers in a row/);
  // A recorded decision keeps whether the AI reply had to be replaced by a fallback.
  assert.equal(finalizeTurnDecision(second, "Fallback question?", true).usedFallback, true);
});

test("a memory weakness is offered for the next subject change, never forced mid-topic", () => {
  const plan = planNextTurn(turn([LONG_WRONG], { adaptiveContext: MEMORY }));
  assert.equal(plan.decision, null, "nothing is recorded before the model decides");
  assert.equal(plan.offeredConcept, "cache invalidation");
  assert.match(plan.guidance, /If the candidate's last answer is complete and you are moving to a new subject/);
  assert.match(plan.guidance, /Do not cut short a follow-up that the last answer needs/);
  assert.ok(plan.guidance.includes(JSON.stringify("cache invalidation")), "concept quoted as a plain label");

  // The model followed up instead: nothing is claimed, and the concept is offered again next turn.
  assert.equal(finalizeTurnDecision(plan, "Is Redis actually persistent by default? What happens on restart?"), null);
  // The model moved to the concept: recorded as a target_gap with an honest reason.
  const used = finalizeTurnDecision(plan, "Okay. Let's move on: how would you handle invalidating cached entries?");
  assert.equal(used.action, "target_gap");
  assert.equal(used.targetConcept, "cache invalidation");
  assert.match(used.reason, /moved to it when the previous subject was complete/);
  // A fallback question never counts as using the concept.
  assert.equal(finalizeTurnDecision(plan, "How would you handle cache invalidation?", true), null);

  // Once used, the next concept is offered.
  const next = planNextTurn(turn([LONG_WRONG, SHORT_CORRECT], { adaptiveContext: MEMORY, adaptiveDecisions: [{ action: "opening" }, used] }));
  assert.equal(next.offeredConcept, "eviction policies");
});

test("the last turn is left to the most useful follow-up; struggling beats offering a concept", () => {
  const final = planNextTurn(turn([SHORT_CORRECT, SHORT_CORRECT, SHORT_CORRECT, SHORT_CORRECT], { adaptiveContext: MEMORY }));
  assert.equal(final.questionIndex, 4);
  assert.equal(final.offeredConcept, "", "no memory concept on the last turn");
  assert.doesNotMatch(final.guidance, /missed in earlier interviews/);
  // Four plain follow-ups on one subject: the probing bound now asks to move on (expected since v1.3).
  assert.match(final.guidance, /already had 3 follow-up questions\. Move to a different subject now/);
  const struggling = planNextTurn(turn(["I don't know"], { adaptiveContext: MEMORY }));
  assert.equal(struggling.decision.action, "simplify");
  assert.equal(struggling.offeredConcept, "");
});

test("concept matching tolerates word endings but not unrelated questions", () => {
  assert.equal(questionMentionsConcept("How would you invalidate cached entries?", "cache invalidation"), true);
  assert.equal(questionMentionsConcept("When would an index slow down your writes?", "indexes"), true);
  assert.equal(questionMentionsConcept("Walk me through your transactions design.", "transactions"), true);
  assert.equal(questionMentionsConcept("How does the event loop work?", "cache invalidation"), false);
  assert.equal(questionMentionsConcept("How would you cache the results?", "cache invalidation"), false, "every significant word is needed");
  assert.equal(questionMentionsConcept("Anything?", ""), false);
});

test("topics map to skills only when they name one; concepts are cleaned and bounded", () => {
  assert.equal(skillForTopic("SQL"), "sql");
  assert.equal(skillForTopic("System design"), "system_design");
  assert.equal(skillForTopic("MERN Stack"), null);
  assert.equal(skillForTopic(""), null);
  const cleaned = cleanTargetConcepts(["  indexes ", "indexes", "x".repeat(200), "joins", "extra"]);
  assert.deepEqual(cleaned.map((c) => c.length), [7, 80, 5]);
});

test("opening decision and server notes reach the prompt as notes, not overrides", () => {
  assert.equal(buildOpeningDecision(undefined).reason, "Opening question at your chosen difficulty.");
  assert.match(buildOpeningDecision(MEMORY).reason, /found 2 concept\(s\).*when the conversation moves to a new subject/);
  assert.equal(guidanceFor({ action: "probe" }), "", "length-based actions no longer produce guidance");

  const interview = { topic: "SQL", difficulty: "medium", totalQuestions: 5, questions: [{ question: "Q1?", answer: "I don't know" }] };
  const last = buildInterviewerMessages(interview, { adaptiveGuidance: planNextTurn(interview).guidance }).at(-1);
  assert.equal(last.role, "system");
  assert.match(last.content, /Server note for this question: The candidate said they could not answer/);
  assert.doesNotMatch(last.content, /takes priority/);
  assert.doesNotMatch(buildInterviewerMessages(interview).at(-1).content, /Server note/, "no guidance, no note");
});

test("C1.1: common ways of saying 'I can't answer' are detected", () => {
  const phrases = [
    "I don't know", "I don't remember", "I am not sure", "I'm not sure", "I can't explain", "I cannot explain",
    "I can't explain it properly", "I cannot explain it properly", "I'm not confident", "I am not confident",
    "I know the concept but cannot explain it", "I know the concept, but honestly I cannot explain it properly.",
    "I can't explain this clearly.", "I'm not confident about this.", "I’m not sure.",
  ];
  for (const phrase of phrases) assert.equal(classifyAnswer(phrase), "dont_know", phrase);
  // The exact C1.5 weak answer now steers (it was missed before).
  const plan = planNextTurn(turn(["I know the concept, but honestly I cannot explain it properly."]));
  assert.equal(plan.decision.action, "simplify");
});

test("C1.1: uncertainty inside a real attempt is not treated as 'I can't answer'", () => {
  const attempts = [
    "I don't remember, but I think AOF logs every write.",
    "Not sure, maybe a B-tree index on created_at?",
    "I am not sure whether AOF fsyncs every write, but I would use everysec.",
    "I can't explain the internals, but it uses a hash table with incremental rehashing.",
    "Next.js renders React pages on the server.",
  ];
  for (const answer of attempts) {
    assert.notEqual(classifyAnswer(answer), "dont_know", answer);
    assert.equal(planNextTurn(turn([answer])).decision, null, answer);
  }
});

// ── v1.3: weakness-ranked retest concepts and bounded probing ──

const NOW_RANK = new Date("2026-06-01T00:00:00Z");
const row = (score, missingConcepts, topic = "Databases and indexing") => ({ score, missingConcepts, topic, difficulty: "medium", occurredAt: NOW_RANK });

test("retest: the weak composite-index concept from a normal interview is ranked first", () => {
  const evidence = [
    row(10, ["query patterns", "selectivity", "cardinality"]),
    row(65, ["cardinality", "covering indexes"]),
    row(0, ["order of columns in composite index", "why that order matters"]),
    row(95, ["handling out-of-order webhook delivery"], "Personal Resume Screen"),
  ];
  assert.equal(rankWeakConcepts(evidence, "dbms", NOW_RANK)[0], "order of columns in composite index");
});

test("retest: priority follows the worst actual score, not how often a concept was missed", () => {
  const evidence = [row(60, ["cardinality"]), row(60, ["cardinality"]), row(60, ["cardinality"]), row(5, ["isolation levels"])];
  assert.deepEqual(rankWeakConcepts(evidence, "dbms", NOW_RANK), ["isolation levels", "cardinality"]);
  // Concepts from good answers (>= 70) are ignored; unrelated resume concepts are dropped.
  const mixed = [
    row(95, ["covering indexes"]),
    row(40, ["webhook reconciliation", "index on payment id"], "Personal Resume Screen"),
  ];
  assert.deepEqual(rankWeakConcepts(mixed, "dbms", NOW_RANK), ["index on payment id"]);
  assert.deepEqual(rankWeakConcepts([], "dbms", NOW_RANK), []);
});

test("retest: practice opens on the weakest concept and records it only if the question tests it", () => {
  const context = { skill: "dbms", targetConcepts: ["order of columns in composite index"] };
  assert.match(openingGuidanceFor("skill_practice", context), /answered weakly before.*"order of columns in composite index".*different question/);
  assert.equal(openingGuidanceFor("standard", context), "", "only for skill practice");
  const tested = finalizeOpeningDecision("skill_practice", context, "Let's start with indexing. In a composite index on category and price, how does the order of the columns change which queries it can serve?");
  assert.equal(tested.targetConcept, "order of columns in composite index");
  const untested = finalizeOpeningDecision("skill_practice", context, "How would you design an ACID transfer?");
  assert.equal(untested.targetConcept, "");
  // A concept already tested at the opening is not offered again later.
  const plan = planNextTurn({ totalQuestions: 5, questions: [{ question: "Q1?", answer: SHORT_CORRECT }], adaptiveDecisions: [tested], adaptiveContext: context });
  assert.equal(plan.offeredConcept, "");
});

test("probing: follow-ups are counted per subject; a named transition starts a new one", () => {
  const q = (question) => ({ question, answer: "a" });
  assert.equal(startsNewSubject("Let's shift to payments. How did you verify signatures?"), true);
  assert.equal(startsNewSubject("Moving to reliability, how would you retry?"), true);
  assert.equal(startsNewSubject("Regarding isolation levels, why repeatable read?"), false, "same-subject reference");
  assert.equal(followUpsOnCurrentSubject([q("Opening?"), q("Why?"), q("And then?")], []), 2);
  assert.equal(followUpsOnCurrentSubject([q("Opening?"), q("Why?"), q("Switching to caching, how?"), q("What TTL?")], []), 1);
  assert.equal(followUpsOnCurrentSubject([q("Opening?"), q("Why?"), q("Gap check?")], [{ questionIndex: 2, action: "target_gap" }]), 0);
});

test("probing: strong answers lead on after two follow-ups; the bound is firm after three", () => {
  const transcript = (n) => ({
    totalQuestions: 8,
    questions: Array.from({ length: n + 1 }, (_, i) => ({ question: i === 0 ? "Let's start with transfers. How?" : `Follow-up ${i}?`, answer: SHORT_CORRECT })),
    adaptiveDecisions: [{ questionIndex: 0, action: "opening" }],
  });
  assert.equal(planNextTurn(transcript(1)).guidance, "", "one follow-up: no limit yet");
  assert.match(planNextTurn(transcript(2)).guidance, /already had 2 follow-up questions\. Unless the last answer was incorrect or clearly incomplete, move to a different subject/);
  const firm = planNextTurn(transcript(3));
  assert.match(firm.guidance, /already had 3 follow-up questions\. Move to a different subject now/);
  // When the interviewer does move on, the reason is recorded.
  assert.equal(finalizeTurnDecision(firm, "Let's shift to caching. How did you size the TTLs?").action, "switch_area");
  assert.equal(finalizeTurnDecision(firm, "Why did that work?"), null, "no claim when it did not move");
});

test("new topics without history or memory are unchanged: no notes on early turns", () => {
  const plan = planNextTurn({ totalQuestions: 5, questions: [{ question: "Let's start with APIs. How?", answer: SHORT_CORRECT }], adaptiveDecisions: [{ questionIndex: 0, action: "opening" }] });
  assert.equal(plan.guidance, "");
  assert.equal(plan.decision, null);
});

// ── Voice Phase 2: natural transitions keep bounded probing correct ──

test("P2: natural transitions start a new subject; same-subject reactions do not", () => {
  assert.equal(startsNewSubject("Let's look at another part of your project. How did you deploy it?"), true);
  assert.equal(startsNewSubject("I want to explore a different decision you made. Why MongoDB?"), true);
  assert.equal(startsNewSubject("Coming back to your deployment setup, how did Nginx route the API?"), true);
  assert.equal(startsNewSubject("Going back to the queue, what happens on redelivery?"), true);
  assert.equal(startsNewSubject("Let's come back to caching. What did you cache?"), true);
  // Same subject: a reaction that refers to the answer, or "explore that further".
  assert.equal(startsNewSubject("Right, so you're using Redis to avoid hitting the database. How would you handle stale data?"), false);
  assert.equal(startsNewSubject("I want to explore that a bit more. What happens when the cache is cold?"), false);
  assert.equal(startsNewSubject("That makes sense, but there's a trade-off with memory. How would you handle it?"), false);
});

test("P2: bounded probing still counts reactions as follow-ups and resets on a natural transition", () => {
  const q = (question) => ({ question, answer: "a" });
  const sameSubject = [
    q("Let's start with caching. What would you cache?"),
    q("Right, so you're caching sessions. How would you expire them?"),
    q("That makes sense, but it costs memory. How would you limit it?"),
  ];
  assert.equal(followUpsOnCurrentSubject(sameSubject, []), 2);
  const plan = planNextTurn({ totalQuestions: 8, questions: sameSubject, adaptiveDecisions: [{ questionIndex: 0, action: "opening" }] });
  assert.match(plan.guidance, /already had 2 follow-up questions/);

  const moved = [...sameSubject.slice(0, 2), q("Coming back to your deployment setup, how did Nginx route the API?")];
  assert.equal(followUpsOnCurrentSubject(moved, []), 0);
  assert.equal(finalizeTurnDecision(plan, "I want to explore a different decision you made. Why MongoDB?").action, "switch_area");
});

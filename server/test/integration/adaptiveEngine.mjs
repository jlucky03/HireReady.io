// Integration test for the adaptive engine (adaptive-v1.1, Phase C1) through the real
// interview API: the server steers only on explicit "I don't know", never by answer
// length; memory concepts are offered for subject changes and recorded only when used;
// conversational lead-ins survive cleaning, praise does not.
// Requirements: local MongoDB on 127.0.0.1:27017. Run from server/:
//   node test/integration/adaptiveEngine.mjs

import assert from "node:assert/strict";
import mongoose from "mongoose";
import { startHarness } from "./harness.mjs";

const { fake, db, call, check, stop } = await startHarness({ port: 5093 });

const LONG_WRONG =
  "Indexes always make every query faster, so I would add an index on every single column of the orders table, including the ones we only write to, because more indexes means the database never has to scan anything.";
const SHORT_CORRECT = "I would add an index on the filtered column.";
const lastSystemMessage = () => fake.lastInterviewerPayload.messages.at(-1).content;
const load = (id) => db.collection("interviews").findOne({ _id: new mongoose.Types.ObjectId(id) });
const submit = (interviewId, questionIndex, answer) =>
  call("POST", "/api/interviews/submit", { interviewId, questionIndex, answer });
const decisionAt = (doc, index) => doc.adaptiveDecisions.filter((d) => d.questionIndex === index);

let failed = 1;
try {
  // Create the dev user, then give it SQL memory with known missed concepts.
  await call("GET", "/api/prep/profile");
  const devUser = await db.collection("users").findOne({ firebaseUid: /^local-dev-/ });
  await db.collection("skillevidences").insertMany(
    [0, 1].map((i) => ({
      user: devUser._id, interview: new mongoose.Types.ObjectId(), questionIndex: i, skill: "sql", score: 20,
      difficulty: "medium", quality: "partial", evidenceMissing: false, occurredAt: new Date(),
      missingConcepts: ["indexes", "query plans"],
    }))
  );

  let sqlId;
  await check("a known-skill interview starts with a memory snapshot and an opening decision", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "SQL", difficulty: "medium" });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    sqlId = String(start.data.interviewId);
    const doc = await load(sqlId);
    assert.deepEqual(doc.adaptiveContext, { skill: "sql", targetConcepts: ["indexes", "query plans"], source: "skill_memory" });
    assert.equal(doc.adaptiveDecisions.length, 1);
    assert.equal(doc.adaptiveDecisions[0].action, "opening");
    assert.equal(doc.adaptiveDecisions[0].engineVersion, "adaptive-v1.4");
    assert.match(doc.adaptiveDecisions[0].reason, /when the conversation moves to a new subject/);
  });

  await check("'I don't know' still steers: simpler question, sent as a server note (not an override)", async () => {
    assert.equal((await submit(sqlId, 0, "I don't know")).status, 200);
    assert.match(lastSystemMessage(), /Server note for this question: The candidate said they could not answer/);
    assert.doesNotMatch(lastSystemMessage(), /takes priority/);
    const [d] = decisionAt(await load(sqlId), 1);
    assert.deepEqual([d.action, d.signal], ["simplify", "dont_know"]);
  });

  await check("two struggles in a row switch area", async () => {
    assert.equal((await submit(sqlId, 1, "no idea")).status, 200);
    assert.equal(decisionAt(await load(sqlId), 2)[0].action, "switch_area");
    assert.match(lastSystemMessage(), /different, related area/);
  });

  await check("a long but wrong answer is not steered by length; a memory concept is recorded only when the question uses it", async () => {
    fake.nextInterviewerText = "Okay. Let's move on to indexes: when would an index actually slow your writes down?";
    const r = await submit(sqlId, 2, LONG_WRONG);
    assert.equal(r.status, 200);
    const prompt = lastSystemMessage();
    assert.doesNotMatch(prompt, /deeper|Adaptive focus/, "no length-based 'go deeper' instruction");
    assert.match(prompt, /If the candidate's last answer is complete and you are moving to a new subject/);
    assert.ok(prompt.includes('"indexes"'));
    assert.equal(r.data.nextQuestion, "Okay. Let's move on to indexes: when would an index actually slow your writes down?");
    const [d] = decisionAt(await load(sqlId), 3);
    assert.equal(d.action, "target_gap");
    assert.equal(d.targetConcept, "indexes");
    assert.equal(d.signal, "detailed", "length is still recorded as a description");
  });

  await check("a short but correct answer on the last turn gets no server note and no decision", async () => {
    assert.equal((await submit(sqlId, 3, SHORT_CORRECT)).status, 200);
    assert.doesNotMatch(lastSystemMessage(), /Server note/);
    assert.match(lastSystemMessage(), /This is the last question you can ask/);
    assert.equal(decisionAt(await load(sqlId), 4).length, 0);
  });

  await check("the report returns only the decisions the server really made", async () => {
    const final = await submit(sqlId, 4, SHORT_CORRECT);
    assert.equal(final.data.status, "completed", JSON.stringify(final.data));
    const report = await call("GET", `/api/interviews/${sqlId}`);
    assert.equal(report.data.questions.length, 5);
    assert.deepEqual(report.data.adaptiveDecisions.map((d) => [d.questionIndex, d.action]), [
      [0, "opening"], [1, "simplify"], [2, "switch_area"], [3, "target_gap"],
    ]);
  });

  await check("a topic without memory: short or long answers produce no steering at all", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    const id = String(start.data.interviewId);
    assert.equal((await load(id)).adaptiveContext, undefined);
    await submit(id, 0, SHORT_CORRECT);
    assert.doesNotMatch(lastSystemMessage(), /Server note/);
    assert.match(fake.lastInterviewerPayload.messages[0].content, /never from the length/);
    await submit(id, 1, LONG_WRONG);
    assert.doesNotMatch(lastSystemMessage(), /Server note/);
    assert.equal((await load(id)).adaptiveDecisions.length, 1, "only the opening decision");
  });

  await check("praise is removed and a repeated acknowledgement is dropped, end to end", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "easy" });
    const id = String(start.data.interviewId);
    fake.nextInterviewerText = "Great answer! Okay, so how would you shard the users collection?";
    const first = await submit(id, 0, SHORT_CORRECT);
    assert.equal(first.data.nextQuestion, "Okay, so how would you shard the users collection?");
    fake.nextInterviewerText = "Okay. Why would that shard key avoid hot spots?";
    const second = await submit(id, 1, SHORT_CORRECT);
    assert.equal(second.data.nextQuestion, "Why would that shard key avoid hot spots?");
    const doc = await load(id);
    assert.equal(doc.questions[2].question, "Why would that shard key avoid hot spots?", "the cleaned text is what is stored");
  });

  await check("when the AI reply is unusable, a recorded decision says a fallback question was used", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "easy" });
    const id = String(start.data.interviewId);
    fake.emptyContent = true;
    const r = await submit(id, 0, "I don't know");
    fake.emptyContent = false;
    assert.equal(r.status, 200);
    const [d] = decisionAt(await load(id), 1);
    assert.equal(d.action, "simplify");
    assert.equal(d.usedFallback, true);
  });

  await check("a duplicate submit does not record a second decision for the same question", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "easy" });
    const id = String(start.data.interviewId);
    const [a, b] = await Promise.all([submit(id, 0, "I don't know"), submit(id, 0, "I don't know")]);
    assert.ok([a.status, b.status].includes(200));
    const doc = await load(id);
    assert.equal(doc.questions.length, 2);
    assert.equal(decisionAt(doc, 1).length, 1);
  });
  await check("C1.1: a multi-part interviewer reply is repaired to one question before it is returned and stored", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    const id = String(start.data.interviewId);
    // Real C1.5 output pattern: second request joined with ", and what", ending in a period.
    fake.nextInterviewerText =
      "Right. How did you design the per-user rate limiting with Redis, and what trade-offs did you consider regarding accuracy versus performance.";
    const r = await submit(id, 0, SHORT_CORRECT);
    assert.equal(r.data.nextQuestion, "Right. How did you design the per-user rate limiting with Redis?");
    assert.equal((await load(id)).questions[1].question, "Right. How did you design the per-user rate limiting with Redis?");
  });

  await check("C1.1: the C1.5 weak answer ('cannot explain it properly') now steers to a simpler question", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    const id = String(start.data.interviewId);
    await submit(id, 0, "I know the concept, but honestly I cannot explain it properly.");
    assert.match(lastSystemMessage(), /Server note for this question: The candidate said they could not answer/);
    const [d] = decisionAt(await load(id), 1);
    assert.deepEqual([d.action, d.signal], ["simplify", "dont_know"]);
  });
  const briefing = () => fake.lastInterviewerPayload.messages[1].content;

  await check("history: a new attempt on the same topic sees recent earlier questions; another topic or user does not", async () => {
    const other = await db.collection("users").insertOne({ firebaseUid: "history-other", email: "history-other@example.test", credits: 0 });
    await db.collection("interviews").insertOne({
      user: other.insertedId, topic: "MERN Stack", difficulty: "easy", mode: "standard", status: "completed",
      questions: [{ question: "OTHER USER QUESTION ABOUT MERN?", answer: "x" }], createdAt: new Date(), updatedAt: new Date(),
    });

    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    assert.equal(start.status, 200);
    assert.match(briefing(), /<<<EARLIER_QUESTIONS>>>/);
    assert.match(briefing(), /Fake question number \d+/, "earlier MERN questions of this candidate are listed");
    assert.equal(briefing().includes("OTHER USER QUESTION"), false, "never another candidate's questions");

    // On the next turn the current interview's own question is not listed as "earlier".
    const id = String(start.data.interviewId);
    const ownFirst = (await load(id)).questions[0].question;
    await submit(id, 0, SHORT_CORRECT);
    const block = briefing().split("<<<EARLIER_QUESTIONS>>>")[1] || "";
    assert.equal(block.includes(ownFirst), false);

    await call("POST", "/api/interviews/start", { topic: "Kubernetes", difficulty: "medium" });
    assert.doesNotMatch(briefing(), /EARLIER_QUESTIONS/, "a new topic starts without history");
  });

  await check("retest: skill practice marks weakly answered earlier questions and asks for different questions", async () => {
    // The SQL interview above had two "I don't know" answers, graded as no answer (weak).
    const start = await call("POST", "/api/interviews/start", { topic: "SQL", mode: "skill_practice", skill: "sql", difficulty: "medium" });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const text = briefing();
    assert.match(text, /\(answered weakly\)/);
    assert.match(text, /test them with a DIFFERENT question/);
    assert.match(text, /Never reveal what a good answer would have been/);
    assert.equal(text.includes("I don't know"), false, "earlier answers are not sent");
  });
  // ── v1.6: repeat check, weakness-ranked retests, bounded probing ──
  const aiLogs = (filter) => db.collection("aicalllogs").find(filter).sort({ createdAt: -1, _id: -1 }).toArray();
  const settle = () => new Promise((r) => setTimeout(r, 300));

  await check("v1.6: a question repeating an earlier interview is regenerated once with a different angle", async () => {
    // The most recent MERN interview is always within the history window.
    const [earlier] = await db.collection("interviews").find({ user: devUser._id, topic: "MERN Stack" }).sort({ createdAt: -1 }).limit(1).toArray();
    const repeated = earlier.questions[0].question;
    fake.interviewerQueue = [repeated]; // first draft repeats; the regeneration uses the default (new) question
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    assert.equal(start.status, 200);
    assert.notEqual(start.data.question, repeated);
    assert.match(lastSystemMessage(), /Your draft repeated a question the candidate has already been asked/);
    await settle();
    const firstCalls = await aiLogs({ feature: "interviewer.first_question" });
    assert.equal(firstCalls[1].outcome, "invalid_output", "the repeated draft is marked");
  });

  await check("v1.6: if the regeneration repeats too, the safe fallback question is used (at most one extra call)", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "MERN Stack", difficulty: "medium" });
    const id = String(start.data.interviewId);
    const [earlier] = await db.collection("interviews")
      .find({ user: devUser._id, topic: "MERN Stack", _id: { $ne: new mongoose.Types.ObjectId(id) } })
      .sort({ createdAt: -1 }).limit(1).toArray();
    const repeated = earlier.questions[0].question;
    const before = (await aiLogs({ feature: "interviewer.follow_up" })).length;
    fake.interviewerQueue = [repeated, `Okay. ${repeated}`];
    const r = await submit(id, 0, SHORT_CORRECT);
    assert.equal(r.status, 200);
    assert.equal((await aiLogs({ feature: "interviewer.follow_up" })).length - before, 2, "one call plus exactly one regeneration");
    assert.notEqual(r.data.nextQuestion, repeated);
    assert.equal(fake.interviewerQueue.length, 0);
  });

  await check("v1.6: DBMS practice retests the weakest concept from a normal interview, with a different question", async () => {
    // A normal (standard-mode) interview where the composite-index question scored 0, plus noisier evidence.
    const normal = await db.collection("interviews").insertOne({
      user: devUser._id, topic: "Databases and indexing", difficulty: "medium", mode: "standard", status: "completed",
      questions: [
        { question: "How would you design a composite index to support queries that filter by category and then order by price?", answer: "x",
          evaluation: { skill: "dbms", score: 0, quality: "no_answer", missingConcepts: ["order of columns in composite index"] } },
      ],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const evidenceRow = (questionIndex, score, missingConcepts, topic = "Databases and indexing") => ({
      user: devUser._id, interview: normal.insertedId, questionIndex, skill: "dbms", score, topic, difficulty: "medium",
      quality: score === 0 ? "no_answer" : "partial", evidenceMissing: false, occurredAt: new Date(), missingConcepts,
    });
    await db.collection("skillevidences").insertMany([
      evidenceRow(0, 0, ["order of columns in composite index"]),
      evidenceRow(1, 60, ["cardinality"]), evidenceRow(2, 60, ["cardinality"]), evidenceRow(3, 60, ["cardinality"]),
      evidenceRow(4, 95, ["handling out-of-order webhook delivery"], "Personal Resume Screen"),
    ]);

    const earlierQuestion = "How would you design a composite index to support queries that filter by category and then order by price?";
    const different = "Let's start with indexing. If a query filters on status and sorts by created date, in what order should the columns of a composite index go?";
    fake.interviewerQueue = [earlierQuestion, different]; // repeat first, then a different question on the same concept
    const start = await fetch("http://127.0.0.1:5093/api/interviews/start", {
      method: "POST",
      headers: { Authorization: "Bearer dev-test-token-12345", "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "DBMS concepts", difficulty: "medium", mode: "skill_practice", skill: "dbms" }),
    }).then((res) => res.json());
    const doc = await load(String(start.interviewId));
    assert.equal(doc.adaptiveContext.targetConcepts[0], "order of columns in composite index", "weakest concept first");
    assert.equal(doc.adaptiveContext.targetConcepts.includes("handling out-of-order webhook delivery"), false);
    const opening = fake.lastInterviewerPayload.messages;
    assert.match(opening[1].content, /\(answered weakly\)/, "the weak question from the normal interview is in the history");
    assert.ok(opening.some((m) => m.role === "system" && /open by testing this concept/.test(m.content)));
    assert.equal(start.question, different, "the repeated question was replaced");
    assert.equal(doc.adaptiveDecisions[0].targetConcept, "order of columns in composite index");
  });

  await check("v1.6: probing is bounded and a strong-answer streak leads to a new subject", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "Payments design", difficulty: "medium" });
    const id = String(start.data.interviewId);
    fake.nextInterviewerText = "Why does that keep the ledger consistent?";
    await submit(id, 0, SHORT_CORRECT);
    fake.nextInterviewerText = "What happens to that guarantee under retries?";
    await submit(id, 1, SHORT_CORRECT);
    // Two follow-ups on the same subject so far: the note asks to move on.
    fake.nextInterviewerText = "Let's shift to caching. How did you choose the cache TTL for balances?";
    const r = await submit(id, 2, SHORT_CORRECT);
    assert.match(lastSystemMessage(), /already had 2 follow-up questions/);
    assert.equal(r.data.nextQuestion, "Let's shift to caching. How did you choose the cache TTL for balances?");
    const [d] = decisionAt(await load(id), 3);
    assert.equal(d.action, "switch_area");
    // The new subject resets the count: no note on the next turn.
    await submit(id, 3, SHORT_CORRECT);
    assert.doesNotMatch(lastSystemMessage(), /follow-up questions/);
  });
  await check("P2: a natural reaction reaches the candidate intact; praise and announcements do not", async () => {
    const start = await call("POST", "/api/interviews/start", { topic: "Caching strategy", difficulty: "medium" });
    const id = String(start.data.interviewId);
    assert.match(fake.lastInterviewerPayload.messages[0].content, /React to what the candidate actually said/);

    fake.nextInterviewerText = "Right, so you're caching the session lookups. How would you handle stale data?";
    const first = await submit(id, 0, SHORT_CORRECT);
    assert.equal(first.data.nextQuestion, "Right, so you're caching the session lookups. How would you handle stale data?");

    fake.nextInterviewerText = "Excellent explanation! Moving on to the next question. How would you size the cache?";
    const second = await submit(id, 1, SHORT_CORRECT);
    assert.equal(second.data.nextQuestion, "How would you size the cache?");
    assert.equal((await load(id)).questions[2].question, "How would you size the cache?", "the cleaned text is what is stored");
  });
} finally {
  failed = await stop();
}
process.exit(failed ? 1 : 0);

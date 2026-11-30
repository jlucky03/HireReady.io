// Run from client/:  node --test test/speechUtils.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canAutoRestart,
  collectRecognitionResults,
  describeSpeechError,
  joinTranscriptParts,
  pickDefaultSpeechLang,
} from "../src/hooks/speechUtils.js";

// Builds the shape of SpeechRecognitionEvent.results: [{ isFinal, 0: { transcript } }]
const results = (...items) =>
  items.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));

test("joinTranscriptParts joins with single spaces and skips empty parts", () => {
  assert.equal(joinTranscriptParts("  typed  text ", "", null, undefined, "spoken"), "typed text spoken");
  assert.equal(joinTranscriptParts(), "");
  assert.equal(joinTranscriptParts("   "), "");
});

test("all final results are kept in order (the original bug lost earlier ones)", () => {
  const list = results(["I would use Redis", true], ["with a TTL", true], ["for sessions", true]);
  assert.deepEqual(collectRecognitionResults(list), {
    finalText: "I would use Redis with a TTL for sessions",
    interimText: "",
  });
});

test("interim text is reported separately and replaced when it becomes final", () => {
  const before = collectRecognitionResults(results(["first part", true], ["second pa", false]));
  assert.deepEqual(before, { finalText: "first part", interimText: "second pa" });

  const after = collectRecognitionResults(results(["first part", true], ["second part", true]));
  assert.deepEqual(after, { finalText: "first part second part", interimText: "" });
});

test("duplicate and cumulative final results do not duplicate text", () => {
  assert.equal(
    collectRecognitionResults(results(["hello there", true], ["Hello there", true])).finalText,
    "hello there"
  );
  // Some Android builds repeat the previous final and extend it.
  assert.equal(
    collectRecognitionResults(results(["use a queue", true], ["use a queue for retries", true])).finalText,
    "use a queue for retries"
  );
  // Different sentences that merely share a word prefix are both kept.
  assert.equal(
    collectRecognitionResults(results(["cache", true], ["caches expire", true])).finalText,
    "cache caches expire"
  );
});

test("empty or missing results are handled", () => {
  assert.deepEqual(collectRecognitionResults(undefined), { finalText: "", interimText: "" });
  assert.deepEqual(collectRecognitionResults(results(["   ", true], ["", false])), {
    finalText: "",
    interimText: "",
  });
});

test("typed text plus two recognition sessions (auto-restart) keeps everything", () => {
  // Mirrors useVoiceInput: base = typed text; each session's text is folded into base on end.
  let base = joinTranscriptParts("My typed intro.");
  const session1 = collectRecognitionResults(results(["first spoken sentence", true]));
  base = joinTranscriptParts(base, session1.finalText, session1.interimText);
  const session2 = collectRecognitionResults(results(["after the pause", true], ["unfinished wor", false]));
  base = joinTranscriptParts(base, session2.finalText, session2.interimText);
  assert.equal(base, "My typed intro. first spoken sentence after the pause unfinished wor");
});

test("speech errors: fatal ones stop listening and have a user message", () => {
  for (const code of ["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"]) {
    const info = describeSpeechError(code);
    assert.equal(info.fatal, true, code);
    assert.ok(info.message.length > 10, code);
  }
  assert.equal(describeSpeechError("no-speech").fatal, false);
  assert.equal(describeSpeechError("aborted").fatal, false);
  const unknown = describeSpeechError("something-new");
  assert.equal(unknown.fatal, true);
  assert.ok(unknown.message.length > 10);
});

test("auto-restart is capped per time window", () => {
  const now = 100_000;
  const limit = { maxRestarts: 5, windowMs: 60_000 };
  const fiveRecent = [now - 1000, now - 2000, now - 3000, now - 4000, now - 5000];
  assert.equal(canAutoRestart(fiveRecent, now, limit).allowed, false);
  assert.equal(canAutoRestart(fiveRecent.slice(0, 4), now, limit).allowed, true);

  const withOld = [now - 61_000, now - 70_000, ...fiveRecent.slice(0, 4)];
  const result = canAutoRestart(withOld, now, limit);
  assert.equal(result.allowed, true);
  assert.equal(result.recent.length, 4);
});

test("default speech language: saved choice, then en-IN browsers, then en-US", () => {
  assert.equal(pickDefaultSpeechLang("en-GB", "en-IN"), "en-GB");
  assert.equal(pickDefaultSpeechLang("fr-FR", "en-IN"), "en-IN");
  assert.equal(pickDefaultSpeechLang(null, "en-in"), "en-IN");
  assert.equal(pickDefaultSpeechLang(null, "en-US"), "en-US");
  assert.equal(pickDefaultSpeechLang(null, ""), "en-US");
});

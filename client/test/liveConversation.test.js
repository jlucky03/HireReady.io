import test from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_RULES,
  canAutoSend,
  countdownSecondsLeft,
  countWords,
  hasNewSpeech,
  keepWaitingForSpeech,
  liveStatusLabel,
  pauseThresholdFor,
  speechFallbackMs,
} from "../src/hooks/liveConversation.js";

test("pause threshold: more thinking time while the answer is still short", () => {
  assert.equal(pauseThresholdFor(""), LIVE_RULES.shortAnswerPauseMs);
  assert.equal(pauseThresholdFor("I would add an index"), LIVE_RULES.shortAnswerPauseMs);
  const long = "I would add an index on the filtered column and check the query plan before and after the change";
  assert.ok(countWords(long) >= LIVE_RULES.shortAnswerWords);
  assert.equal(pauseThresholdFor(long), LIVE_RULES.pauseMs);
  assert.ok(LIVE_RULES.pauseMs >= 2500 && LIVE_RULES.pauseMs <= 3000);
});

test("auto-send needs a real answer, never an accidental short sound", () => {
  assert.equal(canAutoSend(""), false);
  assert.equal(canAutoSend("   "), false);
  assert.equal(canAutoSend("yes"), false);
  assert.equal(canAutoSend("um okay"), false);
  assert.equal(canAutoSend("Use an index."), true);
});

test("new speech during the countdown is detected; finalising the same words is not", () => {
  assert.equal(hasNewSpeech(5, "I would use a queue"), false, "interim → final with the same words");
  assert.equal(hasNewSpeech(5, "I would use a queue because"), true);
});

test("countdown seconds never go negative", () => {
  assert.equal(countdownSecondsLeft(3000, 1000), 2);
  assert.equal(countdownSecondsLeft(3000, 1001), 2);
  assert.equal(countdownSecondsLeft(3000, 2500), 1);
  assert.equal(countdownSecondsLeft(3000, 9000), 0);
});

test("speech fallback timer: estimated speaking time plus margin, capped", () => {
  assert.equal(speechFallbackMs(""), LIVE_RULES.speechFallbackExtraMs);
  const twentyThree = Array.from({ length: 23 }, () => "word").join(" ");
  assert.equal(speechFallbackMs(twentyThree), 10_000 + LIVE_RULES.speechFallbackExtraMs);
  assert.equal(speechFallbackMs("word ".repeat(1000)), LIVE_RULES.speechFallbackMaxMs);
});

test("speech safety timer: keeps the mic off while the browser still speaks, but never forever", () => {
  const text = "How would you index the orders table?"; // estimate: 3043 ms + 4000 ms margin
  const limit = speechFallbackMs(text) + LIVE_RULES.speechOverrunMs;
  const check = (started, stillSpeaking, msSinceStart) => keepWaitingForSpeech({ text, started, stillSpeaking, msSinceStart });
  // Speech never started (no voices, stuck engine): give up so the mic can resume.
  assert.equal(check(false, false, 0), false);
  assert.equal(check(false, true, 0), false);
  // Started, the audio has stopped but no end event came: resume now.
  assert.equal(check(true, false, 7100), false);
  // Started and still speaking (slow voice): keep waiting...
  assert.equal(check(true, true, 7100), true);
  assert.equal(check(true, true, limit - 1), true);
  // ...but not forever (some browsers keep reporting "speaking" after the audio stops).
  assert.equal(check(true, true, limit), false);
  assert.ok(LIVE_RULES.speechStartTimeoutMs > 0 && LIVE_RULES.speechRecheckMs > 0);
});

test("status label follows the conversation state", () => {
  const base = { liveMode: true, countdownActive: false, submitting: false, aiSpeaking: false, isRecording: false };
  assert.equal(liveStatusLabel({ ...base, liveMode: false }), "");
  assert.equal(liveStatusLabel({ ...base, isRecording: true }), "Listening…");
  assert.equal(liveStatusLabel({ ...base, isRecording: true, countdownActive: true }), "Sending your answer…");
  assert.equal(liveStatusLabel({ ...base, submitting: true }), "Interviewer is thinking…");
  assert.equal(liveStatusLabel({ ...base, aiSpeaking: true }), "Interviewer speaking · microphone off");
  assert.equal(liveStatusLabel(base), "Microphone paused");
});

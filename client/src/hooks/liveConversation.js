// Live conversation rules (pure, unit-tested in test/liveConversation.test.js).
// Candidate speaks → pause detected → short countdown → answer sent → question spoken →
// microphone resumes. These helpers hold the timing rules; React wiring is in InterviewRoom.

export const LIVE_RULES = Object.freeze({
  pauseMs: 2500, // silence that ends a longer answer
  shortAnswerPauseMs: 4000, // more thinking time while the answer is still short
  shortAnswerWords: 15,
  minWords: 3, // never auto-send an accidental "yes" / "um"
  countdownMs: 2000, // visible, cancellable delay before sending
  restartLimit: Object.freeze({ maxRestarts: 20, windowMs: 60_000 }), // thinking pauses end browser sessions
  speechWordsPerSecond: 2.3, // text-to-speech pace at rate 0.95, used for the fallback timer
  speechFallbackExtraMs: 4000,
  speechFallbackMaxMs: 90_000,
  speechStartTimeoutMs: 5000, // speech that has not started by then is given up (no voices, stuck engine)
  speechOverrunMs: 10_000, // extra wait while the browser still reports speaking after the estimate
  speechRecheckMs: 500,
});

export const countWords = (text) => String(text || "").trim().split(/\s+/).filter(Boolean).length;

/** Silence (ms) that counts as "finished speaking" for the answer so far. */
export const pauseThresholdFor = (text, rules = LIVE_RULES) =>
  countWords(text) < rules.shortAnswerWords ? rules.shortAnswerPauseMs : rules.pauseMs;

/** Whether an answer is long enough to send automatically. */
export const canAutoSend = (text, rules = LIVE_RULES) => countWords(text) >= rules.minWords;

/** True when the candidate said more after the countdown started (cancels the countdown). */
export const hasNewSpeech = (wordsAtCountdown, text) => countWords(text) > wordsAtCountdown;

/** Whole seconds left in a countdown (never negative). */
export const countdownSecondsLeft = (endsAt, now) => Math.max(0, Math.ceil((endsAt - now) / 1000));

/**
 * Safety timer for text-to-speech: some browsers do not fire "end" for long utterances.
 * Estimated speaking time plus a margin, capped.
 */
export const speechFallbackMs = (text, rules = LIVE_RULES) =>
  Math.min(rules.speechFallbackMaxMs, Math.round((countWords(text) / rules.speechWordsPerSecond) * 1000) + rules.speechFallbackExtraMs);

/**
 * The speech safety timer fired without an end event. True = keep the microphone off and
 * check again: the browser still reports speaking, within the estimate plus speechOverrunMs
 * after speech really started. Speech that never started is given up.
 */
export const keepWaitingForSpeech = ({ text, started, stillSpeaking, msSinceStart }, rules = LIVE_RULES) =>
  Boolean(started && stillSpeaking) && msSinceStart < speechFallbackMs(text, rules) + rules.speechOverrunMs;

/** Short status label for the live conversation indicator. */
export const liveStatusLabel = ({ liveMode, countdownActive, submitting, aiSpeaking, isRecording }) => {
  if (!liveMode) return "";
  if (countdownActive) return "Sending your answer…";
  if (submitting) return "Interviewer is thinking…";
  if (aiSpeaking) return "Interviewer speaking · microphone off";
  if (isRecording) return "Listening…";
  return "Microphone paused";
};

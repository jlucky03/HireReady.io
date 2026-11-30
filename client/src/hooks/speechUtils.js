// Pure helpers for browser speech recognition.
// No React or browser APIs here, so everything can be unit-tested with `node --test`.

export const SPEECH_LANGUAGES = [
  { code: "en-IN", label: "English (India)" },
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
];

const SUPPORTED_CODES = SPEECH_LANGUAGES.map((l) => l.code);

// Saved choice wins; otherwise prefer Indian English for en-IN browsers.
export const pickDefaultSpeechLang = (savedLang, browserLang) => {
  if (SUPPORTED_CODES.includes(savedLang)) return savedLang;
  if (String(browserLang || "").toLowerCase().startsWith("en-in")) return "en-IN";
  return "en-US";
};

// Joins non-empty pieces with exactly one space.
export const joinTranscriptParts = (...parts) =>
  parts
    .map((part) => String(part ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");

const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * Rebuild the transcript of ONE recognition session from its full results list.
 *
 * The Web Speech API keeps every result of the session in `event.results`,
 * so reading the whole list each time (instead of only from `resultIndex`)
 * means earlier sentences can never be lost.
 *
 * Duplicate handling:
 * - A final result identical to the previous one is skipped.
 * - A final result that repeats the previous one and extends it (a known
 *   behaviour on some Android Chrome versions) replaces it.
 */
export const collectRecognitionResults = (results) => {
  const finals = [];
  const interimParts = [];

  for (let i = 0; i < (results?.length ?? 0); i += 1) {
    const result = results[i];
    const text = joinTranscriptParts(result?.[0]?.transcript);
    if (!text) continue;

    if (!result.isFinal) {
      interimParts.push(text);
      continue;
    }

    const previous = finals[finals.length - 1];
    if (previous && sameText(previous, text)) continue;
    if (previous && text.toLowerCase().startsWith(`${previous.toLowerCase()} `)) {
      finals[finals.length - 1] = text;
      continue;
    }
    finals.push(text);
  }

  return {
    finalText: joinTranscriptParts(...finals),
    interimText: joinTranscriptParts(...interimParts),
  };
};

// fatal = stop listening and do not auto-restart.
const SPEECH_ERRORS = {
  "not-allowed": {
    fatal: true,
    message: "Microphone access is blocked. Allow microphone permission in your browser settings, or type your answer.",
  },
  "service-not-allowed": {
    fatal: true,
    message: "Speech recognition is not allowed in this browser. Please type your answer.",
  },
  "audio-capture": {
    fatal: true,
    message: "No microphone was found. Connect a microphone, or type your answer.",
  },
  network: {
    fatal: true,
    message: "The speech service could not be reached. Check your connection and tap the mic again, or type your answer.",
  },
  "language-not-supported": {
    fatal: true,
    message: "This language is not supported by your browser's speech service. Choose another language.",
  },
  "no-speech": {
    fatal: false,
    message: "",
  },
  aborted: {
    fatal: false,
    message: "",
  },
};

export const describeSpeechError = (code) =>
  SPEECH_ERRORS[code] || {
    fatal: true,
    message: "Voice input stopped unexpectedly. Tap the mic to try again, or type your answer.",
  };

export const RESTART_LIMIT = { maxRestarts: 5, windowMs: 60_000 };

// Returns the restart timestamps still inside the window, and whether another restart is allowed.
export const canAutoRestart = (restartTimes, now, limit = RESTART_LIMIT) => {
  const recent = restartTimes.filter((t) => now - t < limit.windowMs);
  return { allowed: recent.length < limit.maxRestarts, recent };
};

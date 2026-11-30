import { useCallback, useEffect, useRef, useState } from "react";
import {
  canAutoRestart,
  collectRecognitionResults,
  describeSpeechError,
  joinTranscriptParts,
} from "./speechUtils";

const RESTART_DELAY_MS = 300;
const FLUSH_TIMEOUT_MS = 1500; // stopAndFlush never waits longer than this for the browser

const getRecognitionClass = () =>
  typeof window === "undefined"
    ? null
    : window.SpeechRecognition || window.webkitSpeechRecognition || null;

/**
 * Browser speech-to-text for the interview room.
 *
 * Transcript model: output = baseText + this session's final text + interim text.
 * - baseText is whatever was already in the answer box when the mic started
 *   (typed text), plus text from earlier recognition sessions.
 * - When the browser ends a session (silence, timeouts), its text is folded into
 *   baseText before any auto-restart, so nothing is lost across restarts.
 *
 * @param {object} options
 * @param {(text: string) => void} options.onTranscript  receives the full merged answer text
 * @param {() => string} options.getCurrentText          returns the current answer text (read on start)
 * @param {string} options.lang                          BCP-47 language, e.g. "en-IN"
 * @param {(text: string) => void} [options.onPause]      live conversation: called when the candidate
 *                                                       has been silent for getPauseMs(text) after speaking
 * @param {(text: string) => number} [options.getPauseMs] silence threshold for the answer so far
 * @param {{maxRestarts: number, windowMs: number}} [options.restartLimit] browser-session restarts allowed
 */
export function useVoiceInput({ onTranscript, getCurrentText, lang = "en-US", onPause, getPauseMs, restartLimit }) {
  const [isSupported] = useState(() => Boolean(getRecognitionClass()));
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState(null); // { code, message } | null

  const recognitionRef = useRef(null);
  const wantListeningRef = useRef(false); // the user's intent, survives browser-initiated stops
  const baseTextRef = useRef("");
  const sessionFinalRef = useRef("");
  const sessionInterimRef = useRef("");
  const restartTimesRef = useRef([]);
  const restartTimerRef = useRef(null);
  const langRef = useRef(lang);
  const onTranscriptRef = useRef(onTranscript);
  const getCurrentTextRef = useRef(getCurrentText);
  const onPauseRef = useRef(onPause);
  const getPauseMsRef = useRef(getPauseMs);
  const restartLimitRef = useRef(restartLimit);
  const pauseTimerRef = useRef(null);
  const sessionActiveRef = useRef(false); // a browser recognition session is running
  const flushResolversRef = useRef([]); // stopAndFlush() callers waiting for the final text

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
    getCurrentTextRef.current = getCurrentText;
    onPauseRef.current = onPause;
    getPauseMsRef.current = getPauseMs;
    restartLimitRef.current = restartLimit;
  }, [onTranscript, getCurrentText, onPause, getPauseMs, restartLimit]);

  const fullText = useCallback(
    () => joinTranscriptParts(baseTextRef.current, sessionFinalRef.current, sessionInterimRef.current),
    []
  );

  const clearPauseTimer = useCallback(() => {
    clearTimeout(pauseTimerRef.current);
    pauseTimerRef.current = null;
  }, []);

  // Live conversation: (re)starts the silence timer for the answer so far.
  const armPauseTimer = useCallback(() => {
    clearPauseTimer();
    if (!onPauseRef.current || !wantListeningRef.current) return;
    const waitMs = getPauseMsRef.current?.(fullText()) ?? 2500;
    pauseTimerRef.current = setTimeout(() => {
      pauseTimerRef.current = null;
      if (wantListeningRef.current) onPauseRef.current?.(fullText());
    }, waitMs);
  }, [clearPauseTimer, fullText]);

  // Hands the final text to everyone waiting in stopAndFlush().
  const resolveFlush = useCallback((text) => {
    const waiting = flushResolversRef.current;
    flushResolversRef.current = [];
    waiting.forEach((resolve) => resolve(text));
  }, []);

  const emitTranscript = useCallback((includeInterim) => {
    onTranscriptRef.current?.(
      joinTranscriptParts(
        baseTextRef.current,
        sessionFinalRef.current,
        includeInterim ? sessionInterimRef.current : ""
      )
    );
  }, []);

  // Starts one recognition session. Returns false if it could not start.
  const startSession = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return false;

    recognition.lang = langRef.current;
    try {
      recognition.start();
      return true;
    } catch (err) {
      // Already running: treat as success instead of crashing the click handler.
      if (err?.name === "InvalidStateError") return true;
      wantListeningRef.current = false;
      setIsListening(false);
      setError({
        code: "start-failed",
        message: "Could not start the microphone. Tap the mic to try again, or type your answer.",
      });
      return false;
    }
  }, []);

  useEffect(() => {
    const Recognition = getRecognitionClass();
    if (!Recognition) return undefined;

    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onstart = () => {
      sessionActiveRef.current = true;
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      const { finalText, interimText } = collectRecognitionResults(event.results);
      sessionFinalRef.current = finalText;
      sessionInterimRef.current = interimText;
      emitTranscript(true);

      // Live conversation: every new result restarts the silence timer.
      armPauseTimer();
    };

    recognition.onerror = (event) => {
      const info = describeSpeechError(event.error);
      if (!info.fatal) return; // e.g. no-speech: onend decides whether to restart
      wantListeningRef.current = false;
      setError({ code: event.error, message: info.message });
    };

    recognition.onend = () => {
      sessionActiveRef.current = false;
      // Keep everything heard in this session (including unfinished words).
      baseTextRef.current = joinTranscriptParts(
        baseTextRef.current,
        sessionFinalRef.current,
        sessionInterimRef.current
      );
      sessionFinalRef.current = "";
      sessionInterimRef.current = "";
      emitTranscript(false);

      if (wantListeningRef.current) {
        const now = Date.now();
        const { allowed, recent } = canAutoRestart(restartTimesRef.current, now, restartLimitRef.current);
        if (allowed) {
          restartTimesRef.current = [...recent, now];
          restartTimerRef.current = setTimeout(() => {
            restartTimerRef.current = null;
            if (wantListeningRef.current) startSession();
          }, RESTART_DELAY_MS);
          return; // still listening from the user's point of view
        }
        wantListeningRef.current = false;
        setError({
          code: "restart-limit",
          message: "Listening paused after repeated silence. Tap the mic to continue.",
        });
      }
      clearPauseTimer();
      setIsListening(false);
      resolveFlush(baseTextRef.current);
    };

    recognitionRef.current = recognition;

    return () => {
      wantListeningRef.current = false;
      clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
      resolveFlush(baseTextRef.current);
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Not running; nothing to abort.
      }
      recognitionRef.current = null;
    };
  }, [emitTranscript, startSession, clearPauseTimer, armPauseTimer, resolveFlush]);

  // Changing language mid-answer: stop the session; onend restarts it with the new language.
  useEffect(() => {
    langRef.current = lang;
    if (!wantListeningRef.current) return;
    try {
      recognitionRef.current?.stop();
    } catch {
      // Not running; the next start uses the new language.
    }
  }, [lang]);

  const start = useCallback(() => {
    if (!recognitionRef.current) {
      setError({
        code: "unsupported",
        message: "Voice input is not supported in this browser. Use Chrome or Edge, or type your answer.",
      });
      return;
    }
    // Already listening (e.g. "Talk now" racing the end of speech): keep the transcript as it is.
    if (wantListeningRef.current) return;
    setError(null);
    baseTextRef.current = joinTranscriptParts(getCurrentTextRef.current?.());
    sessionFinalRef.current = "";
    sessionInterimRef.current = "";
    restartTimesRef.current = [];
    clearPauseTimer();
    wantListeningRef.current = true;
    if (startSession()) setIsListening(true);
  }, [startSession, clearPauseTimer]);

  const stop = useCallback(() => {
    wantListeningRef.current = false;
    clearPauseTimer();
    if (restartTimerRef.current) {
      // Between sessions: text is already saved, so we can stop immediately.
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
      setIsListening(false);
      return;
    }
    // isListening becomes false in onend, after the final words arrive.
    try {
      recognitionRef.current?.stop();
    } catch {
      setIsListening(false);
    }
  }, [clearPauseTimer]);

  /**
   * Stops listening and resolves with the complete final answer text, after the browser
   * has delivered its last words (or after a short safety timeout). Used by auto-send.
   */
  const stopAndFlush = useCallback(
    () =>
      new Promise((resolve) => {
        wantListeningRef.current = false;
        clearPauseTimer();
        if (restartTimerRef.current) {
          // Between sessions: everything is already in baseText.
          clearTimeout(restartTimerRef.current);
          restartTimerRef.current = null;
          setIsListening(false);
          resolve(baseTextRef.current);
          return;
        }
        if (!recognitionRef.current || !sessionActiveRef.current) {
          setIsListening(false);
          resolve(fullText());
          return;
        }
        flushResolversRef.current.push(resolve);
        setTimeout(() => {
          if (flushResolversRef.current.includes(resolve)) {
            flushResolversRef.current = flushResolversRef.current.filter((r) => r !== resolve);
            setIsListening(false);
            resolve(fullText());
          }
        }, FLUSH_TIMEOUT_MS);
        try {
          recognitionRef.current.stop(); // onend folds the last words into baseText and resolves
        } catch {
          setIsListening(false);
          resolveFlush(fullText());
        }
      }),
    [clearPauseTimer, fullText, resolveFlush]
  );

  const toggle = useCallback(() => {
    if (isListening) stop();
    else start();
  }, [isListening, start, stop]);

  const clearError = useCallback(() => setError(null), []);

  // Restarts silence detection without new speech (live conversation: "Keep talking").
  return { isSupported, isListening, error, start, stop, stopAndFlush, toggle, clearError, restartPauseTimer: armPauseTimer };
}

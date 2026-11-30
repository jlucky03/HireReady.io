import { useState, useEffect, useRef, useCallback } from "react";
import { AlertTriangle, ArrowRight, ChevronDown, Info, Mic, MicOff, Square, Volume2 } from "lucide-react";
import { useAuthStore } from "./store/authStore";
import { authFetch } from "./config/api";
import { useVoiceInput } from "./hooks/useVoiceInput";
import { SPEECH_LANGUAGES, pickDefaultSpeechLang } from "./hooks/speechUtils";
import {
  LIVE_RULES,
  canAutoSend,
  countWords,
  countdownSecondsLeft,
  hasNewSpeech,
  keepWaitingForSpeech,
  liveStatusLabel,
  pauseThresholdFor,
  speechFallbackMs,
} from "./hooks/liveConversation";
import { DotWaveSpinner } from "./components/Spinners";
import { Button, Notice } from "./components/ui";
import { textareaClass } from "./components/uiStyles";
import { appendExchange, buildConversation } from "./utils/interviewConversation";

const SPEECH_LANG_STORAGE_KEY = "hireready_speech_lang";
const LIVE_MODE_STORAGE_KEY = "hireready_live_mode";

// Live conversation is on by default; the candidate's choice is remembered.
const readSavedLiveMode = () => {
  try {
    return localStorage.getItem(LIVE_MODE_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
};

// Older versions stored the whole session here, which could restore the wrong
// interview. The server is now the source of truth; only unsent drafts are local.
const LEGACY_SESSION_KEYS = [
  "intervyo_active_id",
  "intervyo_current_step",
  "intervyo_current_question",
  "intervyo_active_topic",
  "intervyo_active_difficulty",
];

const clearLegacySessionKeys = () => {
  try {
    LEGACY_SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // storage unavailable
  }
};

// Unsent answer drafts, one per interview question, so a refresh does not lose typing.
const draftKey = (interviewId, questionIndex) =>
  `hireready_draft:${interviewId}:${questionIndex}`;

const readDraft = (interviewId, questionIndex) => {
  try {
    return localStorage.getItem(draftKey(interviewId, questionIndex)) || "";
  } catch {
    return "";
  }
};

const writeDraft = (interviewId, questionIndex, text) => {
  try {
    if (text.trim()) localStorage.setItem(draftKey(interviewId, questionIndex), text);
    else localStorage.removeItem(draftKey(interviewId, questionIndex));
  } catch {
    // storage unavailable: drafts just won't survive a refresh
  }
};

// authFetch() adds a fresh Firebase token; these are the remaining headers.
const JSON_HEADERS = { "Content-Type": "application/json" };

const readSavedSpeechLang = () => {
  try {
    return localStorage.getItem(SPEECH_LANG_STORAGE_KEY);
  } catch {
    return null; // storage blocked (private mode, etc.)
  }
};

// Helper function to pick a natural English voice
const getPleasantVoice = () => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  return (
    voices.find(
      (v) =>
        v.lang.startsWith("en") &&
        (v.name.includes("Google US English") ||
          v.name.includes("Natural") ||
          v.name.includes("Samantha") ||
          v.name.includes("Zira") ||
          v.name.includes("Karen") ||
          v.name.includes("Victoria"))
    ) ||
    voices.find((v) => v.lang.startsWith("en-US")) ||
    voices.find((v) => v.lang.startsWith("en")) ||
    voices[0] ||
    null
  );
};

export default function InterviewRoom({
  topic,
  difficulty,
  sessionId = null,
  resumedSession = null,
  company = "",
  useTrends = false,
  mode = "standard",
  skill = "",
  onExit,
  onFinished,
}) {
  const { user: authUser, setUser } = useAuthStore();

  const authUserRef = useRef(authUser);
  useEffect(() => {
    authUserRef.current = authUser;
  }, [authUser]);

  // Resuming an existing interview? Its state is loaded from the server, never from localStorage.
  const resumeId = sessionId || resumedSession?._id || null;

  const [activeId, setActiveId] = useState(resumeId);
  const [questionIndex, setQuestionIndex] = useState(0); // 0-based, as stored on the server
  const [totalQuestions, setTotalQuestions] = useState(5);
  const [question, setQuestion] = useState(
    resumeId ? "Restoring your interview..." : "Initializing your secure voice interview..."
  );
  const currentStep = questionIndex + 1;

  const [transcript, setTranscript] = useState(""); // the answer being typed or spoken
  // Earlier questions and answers of this interview, shown above the current question.
  const [conversation, setConversation] = useState([]);
  const conversationListRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [networkError, setNetworkError] = useState("");
  const [infoNotice, setInfoNotice] = useState("");

  // ── Live conversation: pause → visible countdown → auto-send → question spoken → mic resumes ──
  const [liveMode, setLiveMode] = useState(readSavedLiveMode);
  const [countdown, setCountdown] = useState(null); // { endsAt, words } while an auto-send is pending
  const [countdownNow, setCountdownNow] = useState(0);
  const liveModeRef = useRef(liveMode);
  const countdownRef = useRef(null);
  const countdownTimerRef = useRef(null);
  const sendNowRef = useRef(() => {});
  // Synchronous guards (state updates are async, timers and speech events are not).
  const sendingRef = useRef(false); // an auto-send is collecting the final text / submitting
  const submitInFlightRef = useRef(false); // any submit request is running
  const exitingRef = useRef(false);
  const speechTokenRef = useRef(0); // identifies the current interviewer utterance
  const speechFallbackTimerRef = useRef(null);

  const clearCountdown = useCallback(() => {
    clearTimeout(countdownTimerRef.current);
    countdownTimerRef.current = null;
    countdownRef.current = null;
    setCountdown(null);
  }, []);

  // Called by the voice hook after a silence: start the countdown if the answer is real.
  const handleSpeechPause = useCallback((text) => {
    if (!liveModeRef.current || exitingRef.current || sendingRef.current || submitInFlightRef.current) return;
    if (countdownRef.current || !canAutoSend(text)) return;
    const startedAt = Date.now();
    countdownRef.current = { endsAt: startedAt + LIVE_RULES.countdownMs, words: countWords(text) };
    setCountdown(countdownRef.current);
    setCountdownNow(startedAt);
    countdownTimerRef.current = setTimeout(() => sendNowRef.current(), LIVE_RULES.countdownMs);
  }, []);

  const isMounted = useRef(true);
  const hasStartedRef = useRef(false);
  // Drafts are saved only after the real question is known, so a placeholder
  // render can never overwrite a saved draft.
  const draftReadyRef = useRef(false);

  // App passes inline callbacks; keep the latest without re-running effects.
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const utteranceRef = useRef(null);
  const lastSpokenTextRef = useRef("");

  // Stop AI speech synthesis safely
  const stopAiSpeaking = useCallback(() => {
    // A stopped utterance must not trigger the automatic microphone restart.
    speechTokenRef.current += 1;
    clearTimeout(speechFallbackTimerRef.current);
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (isMounted.current) {
      setAiSpeaking(false);
      lastSpokenTextRef.current = "";
    }
  }, []);

  // Dedicated speech recognition callback with instant barge-in
  const handleTranscriptChange = useCallback((text) => {
    if (isMounted.current) {
      if (text && typeof window !== "undefined" && window.speechSynthesis?.speaking) {
        window.speechSynthesis.cancel();
        setAiSpeaking(false);
      }
      if (countdownRef.current && hasNewSpeech(countdownRef.current.words, text)) clearCountdown();
      setTranscript(text);
    }
  }, [clearCountdown]);

  const [speechLang, setSpeechLang] = useState(() =>
    pickDefaultSpeechLang(
      readSavedSpeechLang(),
      typeof navigator !== "undefined" ? navigator.language : ""
    )
  );

  // The voice hook reads the current answer when the mic starts, so typed text is kept.
  const transcriptRef = useRef(transcript);
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);
  const getCurrentTranscript = useCallback(() => transcriptRef.current, []);

  const {
    isSupported: voiceSupported,
    isListening: isRecording,
    error: voiceError,
    start: startVoiceCapture,
    stopAndFlush,
    toggle: toggleVoiceCapture,
    clearError: clearVoiceError,
    restartPauseTimer,
  } = useVoiceInput({
    onTranscript: handleTranscriptChange,
    getCurrentText: getCurrentTranscript,
    lang: speechLang,
    // Live conversation only: detect the end of an answer and allow long thinking pauses.
    onPause: liveMode ? handleSpeechPause : undefined,
    getPauseMs: pauseThresholdFor,
    restartLimit: liveMode ? LIVE_RULES.restartLimit : undefined,
  });

  // After the interviewer finishes speaking: listen again, but only when nothing else is going on.
  const resumeListeningAfterSpeech = useCallback(() => {
    if (!isMounted.current || !liveModeRef.current || exitingRef.current) return;
    if (sendingRef.current || submitInFlightRef.current || !draftReadyRef.current || !voiceSupported) return;
    startVoiceCapture();
  }, [voiceSupported, startVoiceCapture]);

  // "Keep talking": cancel this countdown and measure silence again from now, so staying
  // quiet still leads to a new countdown later (new speech restarts the timer as usual).
  const keepTalking = () => {
    clearCountdown();
    restartPauseTimer();
  };

  // Barge-in ("Talk now", live mode only): stop the interviewer and listen right away for the
  // current question. stopAiSpeaking invalidates the interrupted speech, so its end event and
  // safety timer can no longer resume or restart anything; pause → countdown → send follows.
  const interruptInterviewer = () => {
    stopAiSpeaking();
    resumeListeningAfterSpeech();
  };

  const handleLiveModeChange = (enabled) => {
    liveModeRef.current = enabled;
    setLiveMode(enabled);
    if (!enabled) clearCountdown();
    try {
      localStorage.setItem(LIVE_MODE_STORAGE_KEY, enabled ? "on" : "off");
    } catch {
      // Preference just won't be remembered.
    }
  };

  // Ticking display for the countdown.
  useEffect(() => {
    if (!countdown) return undefined;
    const id = setInterval(() => setCountdownNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [countdown]);

  const handleSpeechLangChange = (e) => {
    const nextLang = e.target.value;
    setSpeechLang(nextLang);
    try {
      localStorage.setItem(SPEECH_LANG_STORAGE_KEY, nextLang);
    } catch {
      // Preference just won't be remembered.
    }
  };

  // Pre-load voices on mount
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      if (window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = () => {
          window.speechSynthesis.getVoices();
        };
      }
    }
  }, []);

  // Text-to-Speech Engine
  // onDone runs once when the utterance has finished (end, error or the safety timer), unless
  // the speech was stopped or replaced first. Live conversation uses it to resume listening.
  // The end of speech is the normal trigger. The safety timer only covers browsers that never
  // report it: it waits for speech to start, then for the estimated speaking time from the
  // real start, and longer (bounded) while the browser still reports speaking.
  const speakText = useCallback((text, onDone) => {
    if (!text) return;
    if (typeof window === "undefined" || !window.speechSynthesis) {
      if (onDone) setTimeout(onDone, 0); // nothing to wait for
      return;
    }

    if (window.speechSynthesis.speaking && lastSpokenTextRef.current === text) {
      return;
    }

    speechTokenRef.current += 1;
    const token = speechTokenRef.current;
    const isCurrent = () => token === speechTokenRef.current; // false once stopped or replaced
    const finish = () => {
      if (!isCurrent()) return; // stopped or replaced: no auto-resume
      speechTokenRef.current += 1;
      clearTimeout(speechFallbackTimerRef.current);
      if (isMounted.current) {
        setAiSpeaking(false);
        lastSpokenTextRef.current = "";
      }
      onDone?.();
    };

    let startedAt = 0;
    const armSafetyTimer = (ms) => {
      clearTimeout(speechFallbackTimerRef.current);
      speechFallbackTimerRef.current = setTimeout(safetyCheck, ms);
    };
    const safetyCheck = () => {
      if (!isCurrent()) return;
      const waiting = keepWaitingForSpeech({
        text,
        started: startedAt > 0,
        stillSpeaking: Boolean(window.speechSynthesis.speaking),
        msSinceStart: Date.now() - startedAt,
      });
      if (waiting) return armSafetyTimer(LIVE_RULES.speechRecheckMs);
      window.speechSynthesis.cancel(); // no interviewer audio may continue under an open microphone
      finish();
    };
    armSafetyTimer(LIVE_RULES.speechStartTimeoutMs); // replaced by the speaking-time timer on start

    window.speechSynthesis.cancel();
    lastSpokenTextRef.current = text;

    const utterance = new SpeechSynthesisUtterance(text);
    utteranceRef.current = utterance;

    utterance.rate = 0.95;
    utterance.pitch = 1.02;

    utterance.onstart = () => {
      if (!isCurrent()) return;
      startedAt = Date.now();
      if (isMounted.current) setAiSpeaking(true);
      armSafetyTimer(speechFallbackMs(text)); // measured from the real start of speech
    };

    utterance.onend = finish;
    utterance.onerror = finish;

    const executeSpeech = () => {
      if (!isCurrent()) return; // a late "voices loaded" event must not speak an old question
      const selectedVoice = getPleasantVoice();
      if (selectedVoice) {
        utterance.voice = selectedVoice;
      }
      window.speechSynthesis.speak(utterance);
    };

    if (window.speechSynthesis.getVoices().length > 0) {
      executeSpeech();
    } else {
      window.speechSynthesis.onvoiceschanged = () => {
        executeSpeech();
        window.speechSynthesis.onvoiceschanged = null;
      };
    }
  }, []);

  // User mic interrupt action
  const handleToggleMicWithInterrupt = () => {
    clearCountdown();
    stopAiSpeaking();
    toggleVoiceCapture();
  };

  // Text typing interrupt action
  const handleTextareaChange = (e) => {
    clearCountdown();
    stopAiSpeaking();
    setTranscript(e.target.value);
  };

  // Start Voice Session
  const startVoiceSession = useCallback(async () => {
    setNetworkError("");

    try {
      const response = await authFetch("/api/interviews/start", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          topic,
          difficulty,
          ...(mode && mode !== "resume" && { mode }),
          ...(skill && { skill }),
          ...(useTrends && { useTrends: true }),
          ...(company && { company }),
        }),
      });

      const data = await response.json();

      if (!isMounted.current) return;

      if (response.ok && (data.question || data.questions)) {
        if (typeof data.remainingCredits === "number") {
          setUser({
            ...authUserRef.current,
            credits: data.remainingCredits,
          });
        }

        const firstQ = data.question || data.questions?.[0]?.question;
        const newId = data.interviewId || data._id;

        draftReadyRef.current = true;
        setActiveId(newId);
        setConversation([]);
        setTotalQuestions(data.totalQuestions || 5); // depends on the mode (e.g. quick = 3)
        setQuestionIndex(0);
        setQuestion(firstQ);
        speakText(firstQ, resumeListeningAfterSpeech);
      } else {
        throw new Error(data.message || "Failed to initialize interview session.");
      }
    } catch (err) {
      if (isMounted.current) {
        setNetworkError(err.message || "Failed to start session.");
        setQuestion("Unable to start interview session.");
      }
    }
  }, [topic, difficulty, company, useTrends, mode, skill, setUser, speakText, resumeListeningAfterSpeech]);

  // Earlier exchanges come from the server's interview record, so a refresh or resume
  // shows the same history. If this fails the interview still works, just without history.
  const loadConversation = useCallback(async (interviewId, currentIndex) => {
    try {
      const res = await authFetch(`/api/interviews/${interviewId}`, { headers: JSON_HEADERS });
      if (!res.ok) return;
      const data = await res.json();
      if (isMounted.current) setConversation(buildConversation(data.questions, currentIndex));
    } catch {
      // History is optional; the current question is already shown.
    }
  }, []);

  // Show exactly what the server says is current. If the interview can no
  // longer take answers (evaluating / completed / failed), open the report.
  const applyServerState = useCallback(
    async (state) => {
      if (!state?.interviewId) return;
      setActiveId(state.interviewId);
      setTotalQuestions(state.totalQuestions || 5);

      if (!state.currentQuestion) {
        let report = { _id: state.interviewId, status: state.status };
        try {
          const res = await authFetch(`/api/interviews/${state.interviewId}`, {
            headers: JSON_HEADERS,
          });
          if (res.ok) report = await res.json();
        } catch {
          // The report page polls for the latest status itself.
        }
        if (isMounted.current) onFinishedRef.current?.(report);
        return;
      }

      draftReadyRef.current = true;
      setQuestionIndex(state.questionIndex);
      setQuestion(state.currentQuestion);
      loadConversation(state.interviewId, state.questionIndex);

      if (state.awaitingNextQuestion) {
        // Answer already saved on the server; only the next question is missing.
        setTranscript(state.savedAnswer || "");
        setInfoNotice("Your answer to this question is saved. Press Submit to continue.");
      } else {
        setTranscript(readDraft(state.interviewId, state.questionIndex));
        setTimeout(() => {
          if (isMounted.current) speakText(state.currentQuestion, resumeListeningAfterSpeech);
        }, 400);
      }
    },
    [speakText, loadConversation, resumeListeningAfterSpeech]
  );

  const restoreSession = useCallback(
    async (interviewId) => {
      try {
        const res = await authFetch(`/api/interviews/${interviewId}/state`, {
          headers: JSON_HEADERS,
        });
        const data = await res.json().catch(() => ({}));
        if (!isMounted.current) return;
        if (!res.ok) throw new Error(data.message || "Could not restore this interview.");
        await applyServerState(data);
      } catch (err) {
        if (isMounted.current) {
          setNetworkError(err.message || "Could not restore this interview.");
          setQuestion("Unable to restore this interview.");
        }
      }
    },
    [applyServerState]
  );

  // Session mount: resume from the server, or start a brand-new interview.
  useEffect(() => {
    isMounted.current = true;
    clearLegacySessionKeys();

    if (resumeId) {
      // Async fetch: state is only set after the server responds, not synchronously.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      restoreSession(resumeId);
    } else if (!hasStartedRef.current) {
      hasStartedRef.current = true;
      startVoiceSession();
    }

    return () => {
      isMounted.current = false;
      clearTimeout(countdownTimerRef.current);
      clearTimeout(speechFallbackTimerRef.current);
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [resumeId, restoreSession, startVoiceSession]);

  // Keep the newest exchange in view when the history grows.
  useEffect(() => {
    const list = conversationListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [conversation.length]);

  // Keep an unsent draft for the current question (survives refresh / pause).
  useEffect(() => {
    if (draftReadyRef.current && activeId) writeDraft(activeId, questionIndex, transcript);
  }, [activeId, questionIndex, transcript]);

  // Submit Answer
  // answerOverride: the final text from a live auto-send (the microphone is already stopped).
  // A button click passes an event, so manual submits keep using the answer box.
  const handleSubmitVoiceAnswer = async (answerOverride) => {
    const liveSend = typeof answerOverride === "string";
    const answerText = liveSend ? answerOverride : transcript;
    if (!answerText.trim() || (!liveSend && isRecording) || submitting || submitInFlightRef.current || !activeId) return;

    submitInFlightRef.current = true;
    clearCountdown();
    stopAiSpeaking();
    setSubmitting(true);
    setNetworkError("");
    setInfoNotice("");
    const answeredIndex = questionIndex;
    const answeredQuestion = question;

    try {
      const response = await authFetch("/api/interviews/submit", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          answer: answerText,
          interviewId: activeId,
          questionIndex: answeredIndex,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!isMounted.current) return;

      // Another request (second tab, late retry) already moved the interview on.
      if (response.status === 409 && data.status === "out_of_sync" && data.state) {
        await applyServerState(data.state);
        if (isMounted.current) setInfoNotice(data.message);
        return;
      }

      if (!response.ok) {
        throw new Error(data.message || "Answer submission failed.");
      }

      if (["evaluating", "completed", "failed"].includes(data.status)) {
        writeDraft(activeId, answeredIndex, "");
        onFinishedRef.current?.(
          data.status === "completed"
            ? data.interviewData || data
            : {
                _id: data.interviewId || activeId,
                status: data.status,
                isFinished: false,
                score: null,
                overallFeedback:
                  data.status === "failed"
                    ? data.message
                    : "Your AI evaluation report is being generated...",
              }
        );
        return;
      }

      const nextPrompt = data.nextQuestion || data.questionText;
      if (!nextPrompt) {
        throw new Error("The next question did not arrive. Please press Submit again.");
      }

      writeDraft(activeId, answeredIndex, "");
      setConversation((previous) => appendExchange(previous, answeredQuestion, answerText));
      setQuestion(nextPrompt);
      setQuestionIndex(
        Number.isInteger(data.currentQuestionIndex) ? data.currentQuestionIndex : answeredIndex + 1
      );
      setTranscript("");

      setTimeout(() => {
        if (isMounted.current) speakText(nextPrompt, resumeListeningAfterSpeech);
      }, 300);
    } catch (err) {
      if (isMounted.current) {
        setNetworkError(
          err.message || "Network transmission error. Please try again."
        );
      }
    } finally {
      submitInFlightRef.current = false;
      if (isMounted.current) {
        setSubmitting(false);
      }
    }
  };

  // Live auto-send: stop listening, wait for the final words, then use the normal submit.
  const sendLiveAnswer = async () => {
    if (sendingRef.current || submitInFlightRef.current || exitingRef.current) return;
    sendingRef.current = true;
    clearCountdown();
    try {
      const finalText = await stopAndFlush();
      if (!isMounted.current || exitingRef.current) return;
      if (!canAutoSend(finalText)) {
        if (liveModeRef.current) startVoiceCapture(); // too short: keep listening
        return;
      }
      await handleSubmitVoiceAnswer(finalText);
    } finally {
      sendingRef.current = false;
    }
  };
  useEffect(() => {
    sendNowRef.current = sendLiveAnswer;
  });

  // "Read again": in live mode the microphone is stopped first (the answer so far is kept),
  // so the interviewer's voice is never recorded, and listening resumes afterwards.
  const readQuestionAgain = async () => {
    clearCountdown();
    if (liveMode && voiceSupported) {
      if (isRecording) await stopAndFlush();
      if (isMounted.current) speakText(question, resumeListeningAfterSpeech);
      return;
    }
    speakText(question);
  };

  // Exit Room Handler
  // Pause: answers so far are already saved on the server; the unsent draft stays local.
  const handleCustomExit = async () => {
    const confirmed = window.confirm(
      "Pause this interview? Your answers so far are saved, and you can resume it later from History."
    );
    if (!confirmed) return;

    exitingRef.current = true;
    clearCountdown();
    stopAiSpeaking();

    if (activeId) {
      try {
        const res = await authFetch(`/api/interviews/${activeId}/abandon`, {
          method: "PATCH",
          headers: JSON_HEADERS,
        });
        // 409 = interview already finished/evaluating, nothing to pause.
        if (!res.ok && res.status !== 409) {
          console.warn("Pause request failed with status", res.status);
        }
      } catch (err) {
        console.warn("Could not pause the interview on the server:", err.message);
      }
    }

    if (typeof onExit === "function") onExit();
  };

  const progressPct = Math.min((currentStep / totalQuestions) * 100, 100);
  const sessionLabel = topic?.startsWith("RESUME_DATA_STREAM:") ? "Resume interview" : topic || "Interview";

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {/* Header */}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="min-w-0">
            <h1 className="truncate font-display text-[17px] font-semibold text-ink">{sessionLabel}</h1>
            <p className="text-xs text-muted">
              {(difficulty || "medium").charAt(0).toUpperCase() + (difficulty || "medium").slice(1)} level
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <span className="text-[13px] text-ink-2">
              Question <span className="tabular font-semibold text-ink">{currentStep}</span> of{" "}
              <span className="tabular">{totalQuestions}</span>
            </span>
            <Button variant="secondary" size="sm" onClick={handleCustomExit}>
              Pause and exit
            </Button>
          </div>
        </div>
        <div className="h-1 w-full bg-subtle">
          <div className="h-full bg-brand transition-all duration-500" style={{ width: `${progressPct}%` }} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 space-y-4 px-4 py-6 sm:px-6">
        {infoNotice && (
          <Notice tone="info" className="flex items-center gap-2">
            <Info size={15} className="shrink-0" /> <span>{infoNotice}</span>
          </Notice>
        )}
        {networkError && (
          <Notice tone="bad" className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" /> <span>{networkError}</span>
          </Notice>
        )}
        {voiceError && (
          <div role="alert">
            <Notice tone="warn" className="flex items-center gap-2">
              <MicOff size={15} className="shrink-0" />
              <span className="flex-1">{voiceError.message}</span>
              <button
                type="button"
                onClick={clearVoiceError}
                aria-label="Dismiss voice message"
                className="cursor-pointer rounded px-1.5 hover:bg-warn/10"
              >
                ✕
              </button>
            </Notice>
          </div>
        )}

        {/* Conversation so far */}
        {conversation.length > 0 && (
          <details open className="group rounded-xl border border-line bg-surface shadow-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-[13px] font-medium text-ink-2 hover:text-ink">
              <span>
                Conversation so far <span className="tabular text-muted">({conversation.length})</span>
              </span>
              <ChevronDown size={16} className="text-muted transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <ol ref={conversationListRef} className="max-h-72 space-y-4 overflow-y-auto border-t border-line px-5 py-4" aria-label="Earlier questions and answers">
              {conversation.map((entry, i) => (
                <li key={i} className="space-y-1.5">
                  <p className="text-[13px] leading-relaxed text-ink">
                    <span className="mr-1.5 font-medium text-brand">Interviewer</span>
                    {entry.question}
                  </p>
                  <p className="whitespace-pre-line rounded-lg bg-subtle px-3 py-2 text-[13px] leading-relaxed text-ink-2">
                    <span className="mr-1.5 font-medium text-ink">You</span>
                    {entry.answer}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        )}

        {/* Question */}
        <section className="rounded-xl border border-line border-l-[3px] border-l-brand bg-surface p-6 shadow-card sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-brand">Interviewer · question {currentStep}</span>
            {aiSpeaking ? (
              <div className="flex items-center gap-1.5">
                {liveMode && voiceSupported && (
                  <Button size="sm" onClick={interruptInterviewer}>
                    <Mic size={14} /> Talk now
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={stopAiSpeaking}>
                  <Square size={12} className="fill-current" /> Stop reading
                </Button>
              </div>
            ) : (
              <Button variant="ghost" size="sm" onClick={readQuestionAgain}>
                <Volume2 size={14} /> Read again
              </Button>
            )}
          </div>
          <p className="mt-3 text-pretty font-display text-[22px] font-medium leading-snug text-ink sm:text-[26px]">{question}</p>
          {aiSpeaking && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-brand">
              <Volume2 size={13} />
              {liveMode && voiceSupported
                ? "Reading the question aloud. The microphone is off until it finishes; press Talk now to answer straight away."
                : "Reading the question aloud. Start speaking or typing to interrupt."}
            </p>
          )}
        </section>

        {/* Answer */}
        <section className="rounded-xl border border-line bg-surface p-6 shadow-card sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[13px] font-medium text-muted">Your answer</span>
              <label
                className={`flex items-center gap-2 text-xs ${voiceSupported ? "cursor-pointer text-ink-2" : "cursor-not-allowed text-muted"}`}
                title={voiceSupported ? "Answers are sent automatically after a short pause" : "Needs speech recognition (Chrome or Edge)"}
              >
                <input
                  type="checkbox"
                  role="switch"
                  checked={liveMode && voiceSupported}
                  disabled={!voiceSupported}
                  onChange={(e) => handleLiveModeChange(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-[#0f6b5f] disabled:cursor-not-allowed"
                />
                Live conversation
              </label>
              {liveMode && voiceSupported && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-tint px-2 py-0.5 text-xs font-medium text-brand" aria-live="polite">
                  <span className={`h-1.5 w-1.5 rounded-full ${isRecording ? "animate-pulse bg-bad" : "bg-brand"}`} aria-hidden />
                  {liveStatusLabel({ liveMode, countdownActive: Boolean(countdown), submitting, aiSpeaking, isRecording })}
                </span>
              )}
            </div>
            {voiceSupported && (
              <label className="flex items-center gap-1.5 text-xs text-muted">
                Speech language
                <select
                  value={speechLang}
                  onChange={handleSpeechLangChange}
                  disabled={submitting}
                  className="h-7 cursor-pointer rounded border border-line-strong bg-surface px-1.5 text-xs text-ink outline-none focus:border-brand"
                >
                  {SPEECH_LANGUAGES.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex shrink-0 flex-col items-center gap-2 sm:w-32">
              <button
                type="button"
                onClick={handleToggleMicWithInterrupt}
                disabled={submitting || !voiceSupported}
                aria-label={isRecording ? "Stop voice input" : "Start voice input"}
                className={`flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border-2 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isRecording
                    ? "border-bad bg-bad text-white hover:bg-bad/90"
                    : "border-brand bg-surface text-brand hover:bg-brand-tint"
                }`}
              >
                {isRecording ? <MicOff size={22} /> : <Mic size={22} />}
              </button>
              <span className={`text-center text-xs ${isRecording ? "font-medium text-bad" : "text-muted"}`}>
                {!voiceSupported ? "Voice not available" : isRecording ? "Recording · tap to stop" : "Tap to speak"}
              </span>
            </div>

            <div className="flex-1 space-y-3">
              <textarea
                value={transcript}
                onChange={handleTextareaChange}
                readOnly={isRecording}
                autoFocus={!voiceSupported}
                aria-label="Your answer"
                placeholder={isRecording ? "Listening… your words appear here." : "Speak using the microphone, or type your answer."}
                className={`${textareaClass} h-36 resize-y leading-relaxed ${isRecording ? "bg-subtle" : ""}`}
              />
              {countdown && (
                <div role="status" className="rounded-lg border border-accent/30 bg-accent-tint px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-ink">
                      Sending your answer in {countdownSecondsLeft(countdown.endsAt, countdownNow)}s…
                    </span>
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={keepTalking}>
                        Keep talking
                      </Button>
                      <Button variant="accent" size="sm" onClick={() => sendNowRef.current()}>
                        Send now
                      </Button>
                    </div>
                  </div>
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200 ease-linear"
                      style={{ width: `${Math.max(0, Math.min(100, ((countdown.endsAt - countdownNow) / LIVE_RULES.countdownMs) * 100))}%` }}
                    />
                  </div>
                </div>
              )}
              {!voiceSupported && (
                <p className="text-xs text-warn">
                  Voice input isn&apos;t available in this browser (use Chrome or Edge), so live conversation is off. You can type your answer and press Submit.
                </p>
              )}
              <div className="flex flex-col-reverse items-stretch justify-between gap-2 sm:flex-row sm:items-center">
                <span className="text-xs text-muted">
                  {liveMode && voiceSupported
                    ? "Live conversation: just pause when you are done and your answer is sent."
                    : isRecording && transcript.trim()
                      ? "Stop the microphone to review and submit."
                      : "Your draft is saved on this device until you submit."}
                </span>
                <Button onClick={handleSubmitVoiceAnswer} disabled={submitting || !transcript.trim() || isRecording}>
                  {submitting ? (
                    <>
                      <DotWaveSpinner /> Submitting…
                    </>
                  ) : (
                    <>
                      Submit answer <ArrowRight size={15} />
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </section>

        <p className="text-center text-xs text-muted">
          There is no time limit. Tapping the microphone or typing stops the question audio immediately.
        </p>
      </main>
    </div>
  );
}

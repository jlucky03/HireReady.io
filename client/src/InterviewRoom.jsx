import { useState, useEffect, useRef, useCallback } from "react";
import {
  Mic,
  MicOff,
  Volume2,
  ArrowRight,
  MessageSquare,
  Headphones,
  AlertTriangle,
  ShieldCheck,
  Radio,
  Square,
} from "lucide-react";
import { useAuthStore } from "./store/authStore";
import { apiUrl } from "./config/api";
import { useVoiceInput } from "./hooks/useVoiceInput";
import { DotWaveSpinner } from "./components/Spinners";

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
  onExit,
  onFinished,
}) {
  const { user: authUser, setUser } = useAuthStore();

  const authUserRef = useRef(authUser);
  useEffect(() => {
    authUserRef.current = authUser;
  }, [authUser]);

  const [currentStep, setCurrentStep] = useState(() => {
    if (resumedSession?.completedSteps) {
      return Math.min(Math.max(resumedSession.completedSteps + 1, 1), 5);
    }
    const savedStep = localStorage.getItem("intervyo_current_step");
    const step = savedStep ? parseInt(savedStep, 10) : 1;
    return Math.min(Math.max(step, 1), 5);
  });

  const [question, setQuestion] = useState(() => {
    if (resumedSession?.questions?.length) {
      const stepIdx = (resumedSession.completedSteps || 1) - 1;
      return (
        resumedSession.questions[stepIdx]?.question ||
        resumedSession.questions[0]?.question ||
        "Resuming your interview..."
      );
    }
    return (
      localStorage.getItem("intervyo_current_question") ||
      "Initializing your secure voice interview..."
    );
  });

  const [activeId, setActiveId] = useState(() => {
    return sessionId || resumedSession?._id || localStorage.getItem("intervyo_active_id") || null;
  });

  const [transcript, setTranscript] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [networkError, setNetworkError] = useState("");

  const isMounted = useRef(true);
  const hasStartedRef = useRef(false);

  const utteranceRef = useRef(null);
  const lastSpokenTextRef = useRef("");

  // Stop AI speech synthesis safely
  const stopAiSpeaking = useCallback(() => {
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
      setTranscript(text);
    }
  }, []);

  const { isListening: isRecording, toggleListening: toggleVoiceCapture } =
    useVoiceInput(handleTranscriptChange);

  const isRecordingRef = useRef(isRecording);
  const toggleVoiceCaptureRef = useRef(toggleVoiceCapture);

  useEffect(() => {
    isRecordingRef.current = isRecording;
    toggleVoiceCaptureRef.current = toggleVoiceCapture;
  }, [isRecording, toggleVoiceCapture]);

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
  const speakText = useCallback((text) => {
    if (typeof window === "undefined" || !window.speechSynthesis || !text) return;

    if (window.speechSynthesis.speaking && lastSpokenTextRef.current === text) {
      return;
    }

    window.speechSynthesis.cancel();
    lastSpokenTextRef.current = text;

    const utterance = new SpeechSynthesisUtterance(text);
    utteranceRef.current = utterance;

    utterance.rate = 0.95;
    utterance.pitch = 1.02;

    utterance.onstart = () => {
      if (isMounted.current) setAiSpeaking(true);
    };

    utterance.onend = () => {
      if (isMounted.current) {
        setAiSpeaking(false);
        lastSpokenTextRef.current = "";
      }
    };

    utterance.onerror = () => {
      if (isMounted.current) {
        setAiSpeaking(false);
        lastSpokenTextRef.current = "";
      }
    };

    const executeSpeech = () => {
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
    stopAiSpeaking();
    toggleVoiceCapture();
  };

  // Text typing interrupt action
  const handleTextareaChange = (e) => {
    stopAiSpeaking();
    setTranscript(e.target.value);
  };

  // Start Voice Session
  const startVoiceSession = useCallback(async () => {
    setNetworkError("");

    try {
      const token = localStorage.getItem("token") || "dev-test-token-12345";

      const response = await fetch(apiUrl("/api/interviews/start"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ topic, difficulty, ...(useTrends && { useTrends: true }), ...(company && { company }) }),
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

        setActiveId(newId);
        setQuestion(firstQ);
        speakText(firstQ);
      } else {
        throw new Error(data.message || "Failed to initialize interview session.");
      }
    } catch (err) {
      if (isMounted.current) {
        setNetworkError(err.message || "Failed to start session.");
        setQuestion("Unable to start interview session.");
      }
    }
  }, [topic, difficulty, company, useTrends, setUser, speakText]);

  // Session mount / resume
  useEffect(() => {
    isMounted.current = true;

    if (resumedSession && resumedSession._id) {
      setActiveId(resumedSession._id);
      const stepIdx = Math.max((resumedSession.completedSteps || 1) - 1, 0);
      const resumeQuestion =
        resumedSession.questions?.[stepIdx]?.question ||
        resumedSession.questions?.[0]?.question ||
        question;

      setQuestion(resumeQuestion);
      setCurrentStep(stepIdx + 1);

      const timer = setTimeout(() => {
        if (isMounted.current) speakText(resumeQuestion);
      }, 500);

      return () => clearTimeout(timer);
    }

    if (!localStorage.getItem("intervyo_active_id")) {
      if (!hasStartedRef.current) {
        hasStartedRef.current = true;
        startVoiceSession();
      }
    } else {
      const savedQ = localStorage.getItem("intervyo_current_question");
      if (savedQ && lastSpokenTextRef.current !== savedQ) {
        const timer = setTimeout(() => {
          if (isMounted.current) {
            speakText(savedQ);
          }
        }, 500);
        return () => clearTimeout(timer);
      }
    }

    return () => {
      isMounted.current = false;
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [resumedSession, startVoiceSession, speakText]);

  // Sync to local storage
  useEffect(() => {
    if (activeId) {
      localStorage.setItem("intervyo_active_id", activeId);
    }
    localStorage.setItem("intervyo_current_step", currentStep.toString());
    localStorage.setItem("intervyo_current_question", question);
  }, [activeId, currentStep, question]);

  const clearSessionStorage = () => {
    localStorage.removeItem("intervyo_active_id");
    localStorage.removeItem("intervyo_current_step");
    localStorage.removeItem("intervyo_current_question");
    localStorage.removeItem("intervyo_active_topic");
    localStorage.removeItem("intervyo_active_difficulty");
  };

  // Submit Answer
  const handleSubmitVoiceAnswer = async () => {
    if (!transcript.trim() || isRecording) return;

    stopAiSpeaking();
    setSubmitting(true);
    setNetworkError("");

    try {
      const token = localStorage.getItem("token") || "dev-test-token-12345";

      const response = await fetch(apiUrl("/api/interviews/submit"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          answer: transcript,
          interviewId: activeId,
          step: currentStep,
        }),
      });

      const data = await response.json();

      if (!isMounted.current) return;

      if (!response.ok) {
        throw new Error(data.message || "Answer submission failed.");
      }

      if (data.status === "evaluating") {
        clearSessionStorage();
        if (onFinished) {
          onFinished({
            _id: data.interviewId || activeId,
            status: "evaluating",
            isFinished: false,
            score: null,
            overallFeedback: "Your AI evaluation report is being generated...",
          });
        }
        return;
      }

      if (data.status === "completed") {
        clearSessionStorage();
        if (onFinished) {
          onFinished(data.interviewData || data.interview || data);
        }
        return;
      }

      const nextPrompt =
        data.nextQuestion ||
        "Can you elaborate further on the architectural tradeoffs of your decision?";

      const nextStepNum = data.currentStep || currentStep + 1;

      setQuestion(nextPrompt);
      setCurrentStep(nextStepNum);
      setTranscript("");

      setTimeout(() => speakText(nextPrompt), 300);
    } catch (err) {
      if (isMounted.current) {
        setNetworkError(
          err.message || "Network transmission error. Please try again."
        );
      }
    } finally {
      if (isMounted.current) {
        setSubmitting(false);
      }
    }
  };

  // Exit Room Handler
  const handleCustomExit = async () => {
    const confirmed = window.confirm(
      "Are you sure you want to pause this interview? Your progress will be saved in History so you can resume later."
    );
    if (!confirmed) return;

    stopAiSpeaking();

    try {
      if (activeId) {
        const token = localStorage.getItem("token") || "dev-test-token-12345";
        await fetch(apiUrl(`/api/interviews/${activeId}/abandon`), {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            lastStep: currentStep,
            status: "abandoned",
          }),
        }).catch(() => {});
      }
    } catch (e) {
      console.warn("Could not save exit state to backend:", e);
    } finally {
      clearSessionStorage();
      if (typeof onExit === "function") onExit();
    }
  };

  const progressPct = Math.min((currentStep / 5) * 100, 100);

  return (
    <div className="h-screen max-h-screen bg-slate-950 text-slate-100 font-sans relative overflow-hidden flex flex-col justify-between p-4 sm:p-6 md:p-8">
      {/* Background ambient glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden opacity-40">
        <div className="absolute -top-40 -left-32 h-96 w-96 rounded-full bg-indigo-600/20 blur-[130px]" />
        <div className="absolute top-1/3 -right-32 h-96 w-96 rounded-full bg-purple-600/20 blur-[130px]" />
      </div>

      <div className="relative z-10 flex flex-col flex-1 max-w-6xl w-full mx-auto justify-between">
        {/* Header */}
        <header className="w-full">
          <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 shadow-md shadow-purple-900/30">
                <Headphones size={18} className="text-white" />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <h1 className="text-sm font-bold tracking-tight text-white">
                    Live Technical Interview
                  </h1>
                  <span className="flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400 border border-emerald-500/20">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    Active
                  </span>
                </div>

                <p className="text-xs text-slate-400 truncate max-w-md">
                  {topic?.startsWith("RESUME_DATA_STREAM:")
                    ? "Resume Screening"
                    : topic || "Adaptive screening"}
                  {difficulty ? ` · ${difficulty}` : ""}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 font-medium">
                <span>Question</span>
                <span className="font-bold text-white text-sm">{currentStep}</span>
                <span>/ 5</span>
              </div>

              <button
                type="button"
                onClick={handleCustomExit}
                className="cursor-pointer rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-red-400 hover:bg-red-500/20 transition"
              >
                Exit Room
              </button>
            </div>
          </div>

          <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </header>

        {networkError && (
          <div className="my-2 flex items-center gap-2.5 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{networkError}</span>
          </div>
        )}

        {/* Main Screening Layout */}
        <main className="my-auto grid grid-cols-1 md:grid-cols-2 gap-6 py-4">
          {/* AI Question Section */}
          <section className="relative flex flex-col justify-between rounded-3xl border border-white/10 bg-[#0B0F17]/85 p-6 backdrop-blur-xl shadow-2xl">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300">
                    <MessageSquare size={14} />
                  </span>
                  <span className="text-[11px] font-bold uppercase tracking-widest text-indigo-300">
                    AI Interviewer
                  </span>
                </div>

                {aiSpeaking && (
                  <button
                    type="button"
                    onClick={stopAiSpeaking}
                    className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-400 hover:bg-red-500/20 transition cursor-pointer"
                  >
                    <Square size={11} className="fill-current" /> Stop AI Voice
                  </button>
                )}
              </div>

              <h2 className="text-pretty text-lg sm:text-xl font-bold leading-relaxed tracking-tight text-white">
                “{question}”
              </h2>
            </div>

            <div className="mt-6 flex items-center justify-between rounded-xl border border-white/5 bg-slate-950/60 p-3">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Volume2
                  size={16}
                  className={
                    aiSpeaking
                      ? "text-indigo-400 animate-pulse"
                      : "text-slate-600"
                  }
                />
                <span className="font-medium text-xs">
                  {aiSpeaking
                    ? "AI is reading question (Speak or type to answer)..."
                    : "Ready for your answer"}
                </span>
              </div>

              {!aiSpeaking && (
                <button
                  type="button"
                  onClick={() => speakText(question)}
                  className="cursor-pointer rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-300 hover:bg-indigo-500/20 transition"
                >
                  Replay Audio
                </button>
              )}
            </div>
          </section>

          {/* User Answer Section */}
          <section className="flex flex-col justify-between rounded-3xl border border-white/10 bg-[#0B0F17]/85 p-6 backdrop-blur-xl shadow-2xl">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-500/15 text-purple-300">
                  <Radio size={14} />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
                  Your Answer
                </span>
              </div>

              {/* Central Mic Button */}
              <div className="flex flex-col items-center justify-center py-2">
                <div className="relative flex items-center justify-center">
                  {isRecording && (
                    <>
                      <span className="absolute h-20 w-20 animate-ping rounded-full bg-red-500/20" />
                      <span className="absolute h-16 w-16 animate-pulse rounded-full bg-red-500/10" />
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleMicWithInterrupt}
                    disabled={submitting}
                    className={`relative z-10 flex h-16 w-16 cursor-pointer items-center justify-center rounded-full border shadow-xl transition-all ${
                      isRecording
                        ? "border-red-400 bg-red-600 text-white hover:bg-red-500"
                        : "border-white/10 bg-gradient-to-br from-indigo-500 to-purple-600 text-white hover:brightness-110"
                    }`}
                  >
                    {isRecording ? <MicOff size={22} /> : <Mic size={22} />}
                  </button>
                </div>

                <p className="mt-2 text-center text-xs font-medium text-slate-400">
                  {isRecording
                    ? "Listening... tap to stop"
                    : "Tap mic to answer or interrupt AI"}
                </p>
              </div>
            </div>

            {/* Answer Textarea and Submit */}
            <div className="mt-2 space-y-3">
              <textarea
                value={transcript}
                onChange={handleTextareaChange}
                placeholder="Type your answer here or speak using the mic above..."
                className="h-20 w-full resize-none rounded-xl border border-white/10 bg-slate-950/60 p-3.5 text-xs sm:text-sm leading-relaxed text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-500 transition"
              />

              <button
                type="button"
                onClick={handleSubmitVoiceAnswer}
                disabled={submitting || !transcript.trim() || isRecording}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-lg shadow-purple-950/40 disabled:cursor-not-allowed disabled:opacity-40 transition"
              >
                {submitting ? (
                  <div className="flex items-center gap-2">
                    <DotWaveSpinner />
                    <span>Evaluating...</span>
                  </div>
                ) : (
                  <>
                    Submit Answer
                    <ArrowRight size={14} />
                  </>
                )}
              </button>
            </div>
          </section>
        </main>

        {/* Footer */}
        <footer className="w-full border-t border-white/5 pt-3 text-center">
          <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-600">
            <ShieldCheck size={13} className="text-emerald-500/70" />
            Barge-in active · clicking mic or typing immediately silences AI speech.
          </p>
        </footer>
      </div>
    </div>
  );
}
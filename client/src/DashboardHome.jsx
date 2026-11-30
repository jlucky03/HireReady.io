import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, FileText, Play, Upload } from "lucide-react";
import { auth } from "./firebase";
import { useAuthStore } from "./store/authStore";
import { authFetch } from "./config/api";
import { DotWaveSpinner } from "./components/Spinners";
import { Badge, Button, Card, EmptyState, Field, Modal, Notice, PageTitle, StatTile } from "./components/ui";
import { inputClass } from "./components/uiStyles";

// How each interview status appears in History and what its button does.
// Evaluating/failed interviews open the report (polling / retry), never the room.
const getHistoryDisplay = (status) => {
  switch (status) {
    case "completed":
      return { label: "Completed", tone: "good", action: "report", buttonLabel: "View report" };
    case "evaluating":
      return { label: "Scoring", tone: "brand", action: "report", buttonLabel: "View status" };
    case "failed":
      return { label: "Scoring failed", tone: "bad", action: "report", buttonLabel: "Retry" };
    case "paused":
    case "abandoned":
      return { label: "Paused", tone: "warn", action: "resume" };
    default:
      return { label: "In progress", tone: "warn", action: "resume" };
  }
};

const INTERVIEW_TYPES = [
  { key: "standard", title: "Standard", text: "5 questions on a topic" },
  { key: "quick", title: "Quick warm-up", text: "3 questions on a topic" },
  { key: "resume", title: "From my resume", text: "5 questions about your projects" },
];

// Short interview tips; one is shown per day.
const DAILY_TIPS = [
  "Pause for two seconds before you answer. It feels long to you, not to them.",
  "Say your trade-offs out loud. \"It depends\" is fine, if you say on what.",
  "If you don't know, say what you would check first. That is still an answer.",
  "Start with the simple version, then improve it. Interviewers love seeing the path.",
  "Use one real example from your project. One honest story beats three buzzwords.",
  "Repeat the question in your own words first. It buys time and avoids wrong turns.",
  "Numbers make answers stick: how many users, how slow, how much faster after.",
];
const tipOfTheDay = () => {
  const day = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  return DAILY_TIPS[day % DAILY_TIPS.length];
};

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

export default function DashboardHome({
  onStartInterview = () => {},
  onResumeInterview = () => {},
  onViewReport = () => {},
  onOpenPrep = () => {},
  history = [],
  showToast = (msg) => alert(msg),
}) {
  const [file, setFile] = useState(null);
  const { user: authUser, setUser } = useAuthStore();

  const [loadingAts, setLoadingAts] = useState(false);
  const [atsResult, setAtsResult] = useState(null);
  const [cachedResumeText, setCachedResumeText] = useState("");

  const [showHistoryModal, setShowHistoryModal] = useState(false);

  const [selectedTopic, setSelectedTopic] = useState("MERN Stack");
  const [interviewMode, setInterviewMode] = useState("standard");
  const [selectedDifficulty, setSelectedDifficulty] = useState("Medium");
  const [company, setCompany] = useState("");
  const [useTrends, setUseTrends] = useState(false);

  // Top item of the practice plan (Phase 5 recommender), shown as "Next practice".
  const [nextPractice, setNextPractice] = useState(undefined); // undefined = loading, null = none

  const userName = authUser?.name || auth.currentUser?.displayName || "Candidate";
  const firstName = userName.trim().split(/\s+/)[0] || "there";
  const credits = authUser?.credits ?? 0;

  useEffect(() => {
    let cancelled = false;
    authFetch("/api/prep/recommendations")
      .then((res) => (res.ok ? res.json() : null))
      .then((plan) => {
        if (!cancelled) setNextPractice(plan?.items?.[0] || null);
      })
      .catch(() => {
        if (!cancelled) setNextPractice(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleCheckAts = async (e) => {
    if (e) e.preventDefault();
    if (!file) {
      showToast("Please upload a PDF resume first.", "warning");
      return;
    }

    setLoadingAts(true);
    setAtsResult(null);

    const formData = new FormData();
    formData.append("resume", file);

    try {
      const response = await authFetch("/api/resume/analyze", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "ATS analysis failed.");

      setAtsResult(data.atsAnalysis);
      setCachedResumeText(data.extractedText || "");

      if (typeof data.remainingCredits === "number") {
        setUser({ ...authUser, credits: data.remainingCredits });
      }

      setInterviewMode("resume");
      showToast(data.cached ? "Instant analysis loaded from cache." : "Resume check complete.", "success");
    } catch (err) {
      console.error("ATS Error:", err);
      showToast(err.message || "ATS analysis failed.", "error");
    } finally {
      setLoadingAts(false);
    }
  };

  const handleLaunchVoiceSession = () => {
    if (interviewMode === "resume" && !cachedResumeText) {
      showToast("Please run the resume check first.", "warning");
      return;
    }

    const focusPayload =
      interviewMode === "resume"
        ? `RESUME_DATA_STREAM: ${cachedResumeText}`
        : selectedTopic;

    onStartInterview({
      topic: focusPayload,
      difficulty: selectedDifficulty.toLowerCase(),
      mode: interviewMode,
      company: company.trim() || undefined,
      useTrends,
    });
  };

  const sessions = Array.isArray(history) ? history : [];
  const scored = sessions.filter((s) => s.status === "completed" && typeof s.score === "number");
  const averageScore = scored.length ? Math.round(scored.reduce((sum, s) => sum + s.score, 0) / scored.length) : null;
  const latestScore = scored[0]?.score ?? null;

  const openHistoryItem = (session, display) => {
    setShowHistoryModal(false);
    if (display.action === "report") onViewReport?.(session);
    else onResumeInterview?.(session);
  };

  return (
    <>
      <PageTitle
        eyebrow={greeting()}
        title={`Welcome back, ${firstName}`}
        description="Practise a spoken interview, then review exactly what to improve."
      />

      {/* Stats */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Interviews completed" value={scored.length} detail={`${sessions.length} started in total`} />
        <StatTile label="Average score" value={averageScore ?? "–"} detail={averageScore === null ? "Complete an interview" : "Out of 100"} />
        <StatTile label="Latest score" value={latestScore ?? "–"} detail={scored[0]?.topic ? scored[0].topic.slice(0, 32) : "No report yet"} />
        <StatTile label="Credits" value={credits} detail="An interview uses 3" accent />
      </div>

      {/* Next practice from the plan */}
      {nextPractice && (
        <section className="mb-6 flex flex-col gap-4 rounded-xl border border-accent/30 bg-accent-tint px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-accent-strong">Recommended next practice</p>
            <h2 className="mt-0.5 font-display text-[21px] font-semibold text-ink">{nextPractice.name}</h2>
            <p className="mt-1 text-[13px] text-ink-2">{nextPractice.reasons?.[0]}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" onClick={onOpenPrep}>
              See plan
            </Button>
            <Button
              variant="accent"
              onClick={() =>
                onStartInterview({
                  topic: nextPractice.practice.topic,
                  difficulty: nextPractice.practice.difficulty,
                  mode: nextPractice.practice.mode || "skill_practice",
                  skill: nextPractice.practice.skill,
                })
              }
            >
              <Play size={15} /> Practise ({nextPractice.practice.difficulty})
            </Button>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        {/* Start an interview */}
        <Card className="lg:col-span-2" title="Start an interview" description="Answer by voice or by typing. Each session uses 3 credits.">
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Interview type">
              {INTERVIEW_TYPES.map((option) => {
                const selected = interviewMode === option.key;
                const disabled = option.key === "resume" && !cachedResumeText;
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => setInterviewMode(option.key)}
                    className={`cursor-pointer rounded-lg border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      selected ? "border-brand bg-brand-tint ring-1 ring-brand" : "border-line bg-surface hover:border-line-strong"
                    }`}
                  >
                    <span className={`block text-sm font-medium ${selected ? "text-brand" : "text-ink"}`}>{option.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">{disabled ? "Run the resume check first" : option.text}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Topic">
                {interviewMode === "resume" ? (
                  <div className={`${inputClass} flex items-center text-muted`}>Based on your resume</div>
                ) : (
                  <select value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)} className={inputClass}>
                    <option value="MERN Stack">MERN Stack</option>
                    <option value="SDE Role">SDE role (general)</option>
                    <option value="System Design">System design</option>
                    <option value="React & Frontend">React and frontend</option>
                    <option value="Node.js & Microservices">Node.js and backend</option>
                  </select>
                )}
              </Field>
              <Field label="Level">
                <select value={selectedDifficulty} onChange={(e) => setSelectedDifficulty(e.target.value)} className={inputClass}>
                  <option value="Easy">Easy · junior</option>
                  <option value="Medium">Medium · SDE-1 / SDE-2</option>
                  <option value="Hard">Hard · senior</option>
                </select>
              </Field>
            </div>

            <Field label="Target company (optional)" hint="Questions follow the style the company is known for.">
              <input
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="e.g. Infosys, Amazon"
                maxLength={100}
                className={inputClass}
              />
            </Field>

            <label className="flex cursor-pointer select-none items-start gap-2.5">
              <input
                type="checkbox"
                checked={useTrends}
                onChange={(e) => setUseTrends(e.target.checked)}
                className="mt-0.5 h-4 w-4 cursor-pointer accent-[#0f6b5f]"
              />
              <span>
                <span className="block text-sm text-ink">Use recent interview discussions</span>
                <span className="block text-xs text-muted">Questions take inspiration from what candidates report online.</span>
              </span>
            </label>

            <div className="flex flex-col-reverse items-stretch justify-between gap-3 border-t border-line pt-5 sm:flex-row sm:items-center">
              <span className="text-xs text-muted">Tip: use headphones so the question audio isn&apos;t picked up by the microphone.</span>
              <Button size="lg" onClick={handleLaunchVoiceSession}>
                Start interview <ArrowRight size={16} />
              </Button>
            </div>
          </div>
        </Card>

        <div className="space-y-6">
          {/* Resume check */}
          <Card title="Resume check" description="ATS-style score with fixes. Uses 1 credit.">
            <div className="space-y-3">
              <label
                className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
                  file ? "border-brand/40 bg-brand-tint" : "border-line-strong bg-sidebar hover:border-brand/50"
                }`}
              >
                <input type="file" accept=".pdf" onChange={handleFileChange} className="hidden" />
                {file ? (
                  <>
                    <CheckCircle2 size={20} className="mb-1.5 text-brand" />
                    <span className="max-w-full truncate text-sm font-medium text-ink">{file.name}</span>
                    <span className="mt-0.5 text-xs text-muted">Click to choose a different file</span>
                  </>
                ) : (
                  <>
                    <Upload size={20} className="mb-1.5 text-muted" />
                    <span className="text-sm font-medium text-ink">Choose a PDF resume</span>
                    <span className="mt-0.5 text-xs text-muted">PDF, up to 5 MB</span>
                  </>
                )}
              </label>
              <Button variant="secondary" onClick={handleCheckAts} disabled={loadingAts || !file} className="w-full">
                {loadingAts ? (
                  <>
                    <DotWaveSpinner /> Checking…
                  </>
                ) : (
                  <>
                    <FileText size={15} /> Check resume
                  </>
                )}
              </Button>
            </div>
          </Card>

          {/* Interview tip */}
          <section className="rounded-xl border border-line border-l-[3px] border-l-accent bg-surface px-5 py-4 shadow-card">
            <p className="text-[13px] font-medium text-accent-strong">Interview tip</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">{tipOfTheDay()}</p>
          </section>

          {/* Recent interviews */}
          <Card
            title="Recent interviews"
            action={
              sessions.length > 4 ? (
                <Button variant="ghost" size="sm" onClick={() => setShowHistoryModal(true)}>
                  View all
                </Button>
              ) : null
            }
          >
            {sessions.length ? (
              <ul className="-my-1 divide-y divide-line">
                {sessions.slice(0, 4).map((session, idx) => (
                  <HistoryRow key={session._id || idx} session={session} onOpen={(display) => openHistoryItem(session, display)} />
                ))}
              </ul>
            ) : (
              <EmptyState title="No interviews yet" text="Your interviews and reports will appear here." />
            )}
          </Card>
        </div>
      </div>

      {/* Resume check result */}
      {atsResult && (
        <Modal title="Resume check result" onClose={() => setAtsResult(null)}>
          <div className="flex items-start gap-4">
            <div className="shrink-0 rounded-lg bg-brand-tint px-4 py-3 text-center">
              <span className="block text-xs text-brand">Score</span>
              <span className="tabular font-display text-3xl font-semibold text-ink">{atsResult.score}%</span>
            </div>
            <p className="text-sm leading-relaxed text-ink-2">{atsResult.summary}</p>
          </div>
          <h3 className="mt-6 text-sm font-semibold text-ink">Suggested improvements</h3>
          <ol className="mt-2 space-y-2">
            {Array.isArray(atsResult.improvements) ? (
              atsResult.improvements.map((item, idx) => (
                <li key={idx} className="flex gap-2.5 text-sm leading-relaxed text-ink-2">
                  <span className="tabular mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-tint text-[11px] font-semibold text-accent-strong">
                    {idx + 1}
                  </span>
                  <span>{typeof item === "string" ? item : item?.suggest || JSON.stringify(item)}</span>
                </li>
              ))
            ) : (
              <li className="text-sm text-ink-2">{atsResult.improvements}</li>
            )}
          </ol>
          <Notice tone="info" className="mt-5">
            &quot;From my resume&quot; is now available under Start an interview.
          </Notice>
        </Modal>
      )}

      {/* All interviews */}
      {showHistoryModal && (
        <Modal title={`All interviews (${sessions.length})`} onClose={() => setShowHistoryModal(false)} width="max-w-2xl">
          <ul className="divide-y divide-line">
            {sessions.map((session, idx) => (
              <HistoryRow key={session._id || idx} session={session} onOpen={(display) => openHistoryItem(session, display)} />
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}

const formatSessionDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "Recent";

// One interview in Recent interviews / All interviews.
function HistoryRow({ session, onOpen }) {
  const display = getHistoryDisplay(session.status);
  const topic = session.topic?.startsWith?.("RESUME_DATA_STREAM:")
    ? "Resume interview"
    : session.topic?.length > 40
      ? `${session.topic.substring(0, 40)}…`
      : session.topic;
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <button type="button" onClick={() => onOpen(display)} className="min-w-0 cursor-pointer text-left">
        <span className="block truncate text-sm font-medium text-ink hover:text-brand">{topic}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {formatSessionDate(session.createdAt)}
          <span className="capitalize">· {session.difficulty || "medium"}</span>
          <Badge tone={display.tone}>{display.label}</Badge>
        </span>
      </button>
      {typeof session.score === "number" ? (
        <span className="tabular shrink-0 font-display text-xl font-semibold text-ink">{session.score}</span>
      ) : (
        <Button variant={display.action === "report" ? "secondary" : "primary"} size="sm" onClick={() => onOpen(display)}>
          {display.action === "report" ? display.buttonLabel : "Resume"}
        </Button>
      )}
    </li>
  );
}

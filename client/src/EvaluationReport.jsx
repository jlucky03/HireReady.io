import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronLeft, Download, Loader2, RotateCcw } from "lucide-react";
import { authFetch } from "./config/api";
import QuestionEvaluationCard from "./components/QuestionEvaluationCard";
import { Button, Notice, PageHeader, ScoreBar } from "./components/ui";
import { scoreTone } from "./components/uiStyles";
import { decisionForQuestion } from "./utils/interviewConversation";

const RUBRIC_LABELS = [
  ["correctness", "Correctness"],
  ["understanding", "Understanding"],
  ["completeness", "Completeness"],
  ["reasoning", "Reasoning"],
  ["practical", "Practical use"],
];

const POLL_INTERVAL_MS = 3000;
// Longer than the server's 3-minute stale-evaluation limit, so the server
// (not the browser) decides when an evaluation has failed.
const MAX_POLL_WAIT_MS = 4 * 60 * 1000;


export default function EvaluationReport({ report, interview, onClose, onBack }) {
  const initialData = report || interview;
  const [liveReport, setLiveReport] = useState(initialData);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [pollState, setPollState] = useState("polling"); // polling | timeout | auth
  const [pollRound, setPollRound] = useState(0);

  const handleExit = onClose || onBack;

  // When a different report is passed in, show it. (Adjusting state during render is
  // React's recommended alternative to copying props into state inside an effect.)
  const [shownInitial, setShownInitial] = useState(initialData);
  if (initialData !== shownInitial) {
    setShownInitial(initialData);
    if (initialData) setLiveReport(initialData);
  }

  // Poll every few seconds while the server says "evaluating". The browser never
  // invents a "failed" result: the server marks stuck evaluations as failed.
  useEffect(() => {
    if (!liveReport?._id || liveReport.status !== "evaluating") return;

    let cancelled = false;
    let timer = null;
    const startedAt = Date.now();

    const poll = async () => {
      if (cancelled) return;
      if (Date.now() - startedAt >= MAX_POLL_WAIT_MS) {
        setPollState("timeout");
        return;
      }

      try {
        const res = await authFetch(`/api/interviews/${liveReport._id}`, {
        });
        if (cancelled) return;

        if (res.status === 401) {
          setPollState("auth");
          return;
        }

        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          if (data.status !== "evaluating") {
            setLiveReport(data);
            return;
          }
        }
      } catch (err) {
        // Temporary network problem: keep polling until the time limit.
        console.warn("Report status check failed, retrying:", err.message);
      }

      if (!cancelled) timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    poll();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [liveReport?._id, liveReport?.status, pollRound]);

  const checkAgain = () => {
    setPollState("polling");
    setPollRound((round) => round + 1);
  };

  if (!liveReport) return null;

  const handleDownloadPDF = () => {
    window.print();
  };

  const handleRetryEvaluation = async () => {
    setRetrying(true);
    setRetryError("");

    try {
      const res = await authFetch(`/api/interviews/${liveReport._id}/retry-evaluation`,
        {
          method: "POST",
        }
      );

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.message || "Failed to retry evaluation.");
      }

      if (data.status === "completed" && data.interviewData) {
        setLiveReport(data.interviewData);
        return;
      }

      setPollState("polling");
      setLiveReport({
        ...liveReport,
        status: "evaluating",
        isFinished: false,
        overallFeedback: "Evaluation retry is in progress. Your report is being regenerated.",
      });
    } catch (err) {
      setRetryError(err.message || "Failed to retry evaluation.");
    } finally {
      setRetrying(false);
    }
  };

  const parseString = (val) => {
    if (!val) return "";
    if (typeof val === "string") return val;
    return val?.feedback || val?.text || JSON.stringify(val);
  };

  if (liveReport.status === "evaluating") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
        <div className="w-full max-w-md rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center gap-3">
            <Loader2 className="animate-spin text-brand" size={22} />
            <h1 className="text-lg font-semibold text-ink">Preparing your report</h1>
          </div>
          <p className="mt-3 text-sm text-ink-2">
            Your answers are saved. Each answer is being scored against the rubric; this usually takes under a minute.
          </p>
          <ol className="mt-4 space-y-1.5 text-[13px] text-ink-2">
            <li className="flex items-center gap-2">
              <CheckCircle2 size={15} className="text-good" /> Answers received
            </li>
            <li className="flex items-center gap-2">
              <Loader2 size={15} className="animate-spin text-brand" /> Scoring each answer
            </li>
          </ol>

          {pollState === "timeout" && (
            <Notice tone="warn" className="mt-4">
              <p>This is taking longer than usual. Your answers are saved.</p>
              <Button variant="secondary" size="sm" onClick={checkAgain} className="mt-2">
                Check again
              </Button>
            </Notice>
          )}
          {pollState === "auth" && (
            <Notice tone="bad" className="mt-4">
              Your session has expired. Please sign in again to see your report.
            </Notice>
          )}

          <Button variant="ghost" size="sm" onClick={handleExit} className="mt-5 -ml-2">
            <ChevronLeft size={15} /> Back to dashboard
          </Button>
        </div>
      </div>
    );
  }

  if (liveReport.status === "failed") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
        <div className="w-full max-w-md rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center gap-2.5">
            <AlertTriangle size={20} className="text-bad" />
            <h1 className="text-lg font-semibold text-ink">The report could not be generated</h1>
          </div>
          <p className="mt-3 text-sm text-ink-2">
            Your answers are saved, but scoring failed. Retrying is safe and won&apos;t use extra credits.
          </p>
          {liveReport.overallFeedback && (
            <div className="mt-4 rounded-md border border-line bg-subtle p-3 text-[13px] text-ink-2">
              {parseString(liveReport.overallFeedback)}
            </div>
          )}
          {retryError && (
            <p role="alert" className="mt-3 text-[13px] text-bad">
              {retryError}
            </p>
          )}
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Button onClick={handleRetryEvaluation} disabled={retrying}>
              {retrying ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Retrying…
                </>
              ) : (
                <>
                  <RotateCcw size={15} /> Retry scoring
                </>
              )}
            </Button>
            <Button variant="secondary" onClick={handleExit}>
              Back to dashboard
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const strengthsList = Array.isArray(liveReport.strengths) ? liveReport.strengths : [];
  const weaknessesList = Array.isArray(liveReport.weaknesses) ? liveReport.weaknesses : [];
  const suggestionsList = Array.isArray(liveReport.suggestions) ? liveReport.suggestions : [];
  const score = liveReport.score ?? 0;
  const tone = scoreTone(liveReport.score);
  const toneText = { good: "text-good", warn: "text-warn", bad: "text-bad", neutral: "text-ink" }[tone];
  const sessionTitle = liveReport.topic?.startsWith?.("RESUME_DATA_STREAM:") ? "Resume interview" : liveReport.topic;
  const dateLabel = liveReport.createdAt
    ? new Date(liveReport.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })
    : "";

  return (
    <div className="min-h-screen bg-canvas text-ink print:bg-white">
      <PageHeader
        className="print:hidden"
        title="Interview report"
        onBack={handleExit}
        backLabel="Back"
        actions={
          <Button variant="secondary" size="sm" onClick={handleDownloadPDF}>
            <Download size={14} /> Save as PDF
          </Button>
        }
      />

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6 print:max-w-none print:p-0">
        {/* Summary */}
        <section className="rounded-xl border border-line bg-surface p-6 shadow-card sm:p-7 print:border-gray-300 print:shadow-none">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <div className="shrink-0 sm:w-36">
              <span className="block text-[13px] text-muted">Overall score</span>
              <span className={`tabular font-display text-5xl font-semibold ${toneText}`}>
                {score}
                <span className="text-lg font-normal text-muted">/100</span>
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-2xl font-semibold text-ink">{sessionTitle || "Interview"}</h1>
              <p className="mt-0.5 text-[13px] text-muted">
                {[
                  dateLabel,
                  liveReport.difficulty && `${liveReport.difficulty.charAt(0).toUpperCase()}${liveReport.difficulty.slice(1)} level`,
                  liveReport.questions?.length && `${liveReport.questions.length} questions`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p className="mt-3 text-sm leading-relaxed text-ink-2">
                {parseString(liveReport.overallFeedback) || "No summary available."}
              </p>
              {liveReport.evaluationVersion && (
                <p className="mt-2 text-xs text-muted">The overall score is the average of the question scores below.</p>
              )}
            </div>
          </div>

          {liveReport.rubricAverages && (
            <div className="mt-6 border-t border-line pt-5">
              <h2 className="text-sm font-semibold text-ink">
                Average by dimension <span className="font-normal text-muted">(0–4)</span>
              </h2>
              <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-5">
                {RUBRIC_LABELS.map(([key, label]) => {
                  const value = Number(liveReport.rubricAverages[key]) || 0;
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-[13px]">
                        <dt className="text-ink-2">{label}</dt>
                        <dd className="tabular font-medium text-ink">{value}</dd>
                      </div>
                      <ScoreBar value={(value / 4) * 100} />
                    </div>
                  );
                })}
              </dl>
            </div>
          )}
        </section>

        {/* Strengths / weaknesses / suggestions */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[
            ["What went well", strengthsList, "No specific strengths were recorded.", "border-t-good"],
            ["What to work on", weaknessesList, "No specific weaknesses were recorded.", "border-t-bad"],
            ["Next steps", suggestionsList, "No suggestions were recorded.", "border-t-accent"],
          ].map(([title, items, empty, accent]) => (
            <section key={title} className={`rounded-xl border border-line border-t-[3px] ${accent} bg-surface p-5 shadow-card print:break-inside-avoid`}>
              <h2 className="text-sm font-semibold text-ink">{title}</h2>
              {items.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed text-ink-2">
                  {items.map((x, i) => (
                    <li key={i}>{parseString(x)}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[13px] text-muted">{empty}</p>
              )}
            </section>
          ))}
        </div>

        {/* Per question */}
        <section className="space-y-3">
          <h2 className="pt-3 font-display text-xl font-semibold text-ink">Question by question</h2>
          {Array.isArray(liveReport.questions) &&
            liveReport.questions.map((q, idx) => (
              <QuestionEvaluationCard
                key={idx}
                question={q}
                index={idx}
                decision={decisionForQuestion(liveReport.adaptiveDecisions, idx)}
              />
            ))}
        </section>
      </main>
    </div>
  );
}

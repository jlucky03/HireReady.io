import { useEffect, useState } from "react";
import {
  Award,
  MessageSquare,
  BookOpen,
  ChevronLeft,
  ShieldCheck,
  Download,
  Loader2,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";
import { apiUrl } from "./config/api";

export default function EvaluationReport({ report, interview, onClose, onBack }) {
  const initialData = report || interview;
  const [liveReport, setLiveReport] = useState(initialData);
  const [retrying, setRetrying] = useState(false);

  const handleExit = onClose || onBack;

  useEffect(() => {
    if (initialData) {
      setLiveReport(initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (!liveReport?._id || liveReport.status !== "evaluating") return;

    let isCancelled = false;
    const START_TIME = Date.now();
    const TOTAL_TIMEOUT_MS = 30000;

    let attempt = 0;
    const MAX_POLL_FAILURES = 5;
    let consecutiveFails = 0;

    const pollReport = async () => {
      if (isCancelled) return;

      if (Date.now() - START_TIME >= TOTAL_TIMEOUT_MS) {
        setLiveReport((prev) => ({
          ...prev,
          status: "failed",
          overallFeedback: "Evaluation generation timed out. Please retry.",
        }));
        return;
      }

      try {
        let token = localStorage.getItem("token");
        if (!token || token === "null" || token === "undefined") {
          token = "dev-test-token-12345";
        }

        const res = await fetch(apiUrl(`/api/interviews/${liveReport._id}`), {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (res.status === 401) {
          console.warn("Polling stopped: authentication expired.");
          return;
        }

        const data = await res.json();

        if (res.ok && (data.status === "completed" || data.status === "failed")) {
          setLiveReport(data.interviewData || data.interview || data);
          return;
        }

        consecutiveFails = 0;
      } catch (err) {
        consecutiveFails++;
        console.error(`Poll attempt failed (${consecutiveFails}/${MAX_POLL_FAILURES}):`, err.message);

        if (consecutiveFails >= MAX_POLL_FAILURES) {
          setLiveReport((prev) => ({
            ...prev,
            status: "failed",
            overallFeedback: "Evaluation polling encountered repeated errors. Please retry.",
          }));
          return;
        }
      }

      attempt += 1;
      const nextDelay = Math.min(2000 * Math.pow(2, attempt), 16000);

      setTimeout(() => {
        if (!isCancelled) pollReport();
      }, nextDelay);
    };

    pollReport();

    return () => {
      isCancelled = true;
    };
  }, [liveReport?._id, liveReport?.status]);

  if (!liveReport) return null;

  const handleDownloadPDF = () => {
    window.print();
  };

  const handleRetryEvaluation = async () => {
    try {
      setRetrying(true);

      let token = localStorage.getItem("token");
      if (!token || token === "null" || token === "undefined") {
        token = "dev-test-token-12345";
      }

      const res = await fetch(
        apiUrl(`/api/interviews/${liveReport._id}/retry-evaluation`),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message || "Failed to retry evaluation.");
      }

      setLiveReport({
        ...liveReport,
        status: "evaluating",
        isFinished: false,
        overallFeedback: "Evaluation retry is queued. Your report is being regenerated.",
      });
    } catch (err) {
      alert(err.message || "Failed to retry evaluation.");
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
      <div className="min-h-screen bg-[#0B0F19] text-gray-100 flex items-center justify-center p-6">
        <div className="bg-[#151D30] border border-gray-800 rounded-2xl p-8 max-w-xl w-full text-center shadow-2xl">
          <Loader2 className="animate-spin mx-auto text-purple-400 mb-4" size={42} />

          <h1 className="text-2xl font-black text-white">Generating Evaluation Report</h1>

          <p className="text-sm text-gray-400 mt-3 leading-relaxed">
            Your interview has been submitted successfully. Processing your AI evaluation in the background.
          </p>

          <div className="mt-6 bg-[#0B0F19] border border-gray-800 rounded-xl p-4 text-left text-xs text-gray-400 space-y-1">
            <p>✔ Interview answers received</p>
            <p>✔ Evaluation job queued</p>
            <p>⚡ Generating AI scoring metrics...</p>
          </div>

          <button
            onClick={handleExit}
            className="mt-6 text-xs font-bold uppercase tracking-wider text-gray-400 hover:text-white cursor-pointer"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (liveReport.status === "failed") {
    return (
      <div className="min-h-screen bg-[#0B0F19] text-gray-100 flex items-center justify-center p-6">
        <div className="w-full max-w-xl rounded-3xl border border-red-500/20 bg-[#151D30]/90 p-8 text-center shadow-2xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertTriangle size={34} />
          </div>

          <h1 className="mt-6 text-2xl font-black text-white">Evaluation Failed</h1>

          <p className="mt-3 text-sm leading-relaxed text-gray-400">
            Your interview answers were recorded, but evaluation encountered an issue. You can retry safely.
          </p>

          {liveReport.overallFeedback && (
            <div className="mt-4 rounded-2xl border border-white/10 bg-[#0B0F19] p-4 text-left text-xs text-gray-400">
              <p className="font-bold uppercase tracking-wider text-gray-500 mb-2">System Message</p>
              <p>{parseString(liveReport.overallFeedback)}</p>
            </div>
          )}

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <button
              onClick={handleRetryEvaluation}
              disabled={retrying}
              className="flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 px-5 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-lg transition-all hover:opacity-90 disabled:opacity-60 cursor-pointer"
            >
              {retrying ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Retrying...
                </>
              ) : (
                <>
                  <RotateCcw size={15} />
                  Retry Evaluation
                </>
              )}
            </button>

            <button
              onClick={handleExit}
              className="rounded-2xl border border-white/10 bg-white/5 px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-300 transition-all hover:bg-white/10 hover:text-white cursor-pointer"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  const strengthsList = Array.isArray(liveReport.strengths) ? liveReport.strengths : [];
  const weaknessesList = Array.isArray(liveReport.weaknesses) ? liveReport.weaknesses : [];
  const suggestionsList = Array.isArray(liveReport.suggestions) ? liveReport.suggestions : [];

  return (
    <div className="min-h-screen bg-[#0B0F19] text-gray-100 p-6 md:p-12 overflow-y-auto font-sans print:bg-white print:text-black print:p-0">
      <div className="max-w-4xl mx-auto space-y-8 print:space-y-6">
        <div className="flex justify-between items-center border-b border-gray-800 pb-4 select-none print:hidden">
          <button
            onClick={handleExit}
            className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            <ChevronLeft size={16} /> Return to Dashboard
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadPDF}
              className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold uppercase tracking-wider px-4 py-2 rounded-xl transition-all shadow-md cursor-pointer"
            >
              <Download size={14} /> Download Report PDF
            </button>

            <div className="flex items-center gap-1.5 text-xs font-mono tracking-widest text-emerald-400 uppercase bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-xl">
              <ShieldCheck size={14} /> Audit Completed
            </div>
          </div>
        </div>

        <div className="bg-[#151D30]/80 border border-gray-800 rounded-2xl p-6 md:p-8 flex flex-col md:flex-row items-center gap-8 relative overflow-hidden shadow-2xl print:bg-gray-100 print:border-gray-300 print:text-black">
          <div className="text-center bg-[#0B0F19] border border-gray-800 px-8 py-6 rounded-2xl shrink-0 shadow-inner select-none print:bg-white print:border-gray-300">
            <span className="block text-[10px] uppercase font-black tracking-widest text-gray-500 print:text-gray-600">
              Evaluation Grade
            </span>
            <span className="text-5xl font-black text-purple-400 tracking-tight print:text-purple-700">
              {liveReport.score ?? 0}%
            </span>
          </div>

          <div className="space-y-2 text-center md:text-left">
            <h2 className="text-xl font-bold text-white uppercase tracking-wide print:text-black">
              Technical Assessment Synthesis
            </h2>
            <p className="text-xs text-gray-400 leading-relaxed max-w-xl select-text print:text-gray-700">
              {parseString(liveReport.overallFeedback) ||
                "The multi-round validation loop has evaluated your answers against industry standards."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#151D30]/60 border border-gray-800 rounded-2xl p-5">
            <h3 className="text-xs font-black uppercase text-emerald-400 mb-3">Strengths</h3>
            {strengthsList.length > 0 ? (
              <ul className="space-y-2 text-xs text-gray-300">
                {strengthsList.map((x, i) => (
                  <li key={i}>• {parseString(x)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-gray-500 italic">No specific strengths recorded.</p>
            )}
          </div>

          <div className="bg-[#151D30]/60 border border-gray-800 rounded-2xl p-5">
            <h3 className="text-xs font-black uppercase text-red-400 mb-3">Weaknesses</h3>
            {weaknessesList.length > 0 ? (
              <ul className="space-y-2 text-xs text-gray-300">
                {weaknessesList.map((x, i) => (
                  <li key={i}>• {parseString(x)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-gray-500 italic">No specific weaknesses recorded.</p>
            )}
          </div>

          <div className="bg-[#151D30]/60 border border-gray-800 rounded-2xl p-5">
            <h3 className="text-xs font-black uppercase text-blue-400 mb-3">Suggestions</h3>
            {suggestionsList.length > 0 ? (
              <ul className="space-y-2 text-xs text-gray-300">
                {suggestionsList.map((x, i) => (
                  <li key={i}>• {parseString(x)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-gray-500 italic">No suggestions recorded.</p>
            )}
          </div>
        </div>

        <div className="space-y-6 print:space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-widest text-gray-500 select-none print:text-black print:text-sm">
            Round-by-Round Breakdown Matrix
          </h3>

          {Array.isArray(liveReport.questions) &&
            liveReport.questions.map((q, idx) => (
              <div
                key={idx}
                className="bg-[#151D30]/40 border border-gray-800 rounded-2xl p-6 space-y-4 shadow-md"
              >
                <div className="flex items-center gap-2 select-none">
                  <span className="flex items-center justify-center w-5 h-5 bg-purple-600/10 border border-purple-500/20 text-purple-400 rounded-md text-[10px] font-mono font-bold">
                    0{idx + 1}
                  </span>
                  <span className="text-xs font-mono text-gray-300 font-bold">
                    {parseString(q.question || q.questionText)}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="bg-[#0B0F19]/60 border border-gray-800/60 p-4 rounded-xl space-y-2">
                    <span className="text-[9px] uppercase font-bold tracking-wider text-gray-500 flex items-center gap-1 select-none">
                      <MessageSquare size={11} /> Your Speech Transcript
                    </span>
                    <p className="text-xs text-gray-300 leading-relaxed font-mono italic">
                      "{parseString(q.answer) || "No answer recorded."}"
                    </p>
                  </div>

                  <div className="bg-purple-950/10 border border-purple-900/20 p-4 rounded-xl space-y-2">
                    <span className="text-[9px] uppercase font-bold tracking-wider text-purple-400 flex items-center gap-1 select-none">
                      <BookOpen size={11} /> Ideal Expert Response Solution
                    </span>
                    <p className="text-xs text-purple-200/90 leading-relaxed">
                      {parseString(q.idealAnswer) || "Focus on clear architecture and tradeoff details."}
                    </p>
                  </div>
                </div>

                <div className="bg-[#0B0F19] border border-gray-800 p-3.5 rounded-xl flex gap-2.5 items-start">
                  <Award size={14} className="text-amber-500 shrink-0 mt-0.5 select-none" />
                  <div className="space-y-0.5">
                    <span className="block text-[9px] uppercase font-bold tracking-wider text-amber-500 select-none">
                      Target Correction Metrics
                    </span>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      {parseString(q.feedback) || "Good technical coverage."}
                    </p>
                  </div>
                </div>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
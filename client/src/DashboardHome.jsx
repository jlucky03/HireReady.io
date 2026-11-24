import { useState } from "react";
import BuyCredits from "./BuyCredits";
import PaymentHistory from "./PaymentHistory";
import {
  FileText,
  Volume2,
  Upload,
  History,
  Award,
  UserCheck,
  Play,
  CreditCard,
  Receipt,
  TrendingUp,
  Sparkles,
  LogOut,
  Zap,
  CheckCircle2,
  ArrowRight,
  X,
  FileCheck,
} from "lucide-react";
import { auth } from "./firebase";
import { useAuthStore } from "./store/authStore";
import { apiUrl } from "./config/api";
import { DotWaveSpinner } from "./components/Spinners";

export default function DashboardHome({
  onStartInterview = () => {},
  onResumeInterview = () => {},
  onViewReport = () => {},
  onOpenProgress = () => {},
  onLogout = () => {},
  history = [],
  showToast = (msg) => alert(msg),
}) {
  const [file, setFile] = useState(null);
  const { user: authUser, setUser, logoutStore } = useAuthStore();

  const [loadingAts, setLoadingAts] = useState(false);
  const [atsResult, setAtsResult] = useState(null);
  const [cachedResumeText, setCachedResumeText] = useState("");

  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showBuyCredits, setShowBuyCredits] = useState(false);
  const [showPaymentHistory, setShowPaymentHistory] = useState(false);

  const [selectedTopic, setSelectedTopic] = useState("MERN Stack");
  const [interviewMode, setInterviewMode] = useState("standard");
  const [selectedDifficulty, setSelectedDifficulty] = useState("Medium");
  const [company, setCompany] = useState("");
  const [useTrends, setUseTrends] = useState(false);

  const userName = authUser?.name || auth.currentUser?.displayName || "Candidate";
  const userInitial = userName?.trim()?.charAt(0)?.toUpperCase() || "C";
  const credits = authUser?.credits ?? 100;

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
      const token = localStorage.getItem("token") || "dev-test-token-12345";
      const response = await fetch(apiUrl("/api/resume/analyze"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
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
      showToast(data.cached ? "Instant analysis loaded from cache." : "ATS analysis complete.", "success");
    } catch (err) {
      console.error("ATS Error:", err);
      showToast(err.message || "ATS analysis failed.", "error");
    } finally {
      setLoadingAts(false);
    }
  };

  const handleLaunchVoiceSession = () => {
    if (interviewMode === "resume" && !cachedResumeText) {
      showToast("Please run ATS resume scan first.", "warning");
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

  const handleUserLogout = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    try {
      if (auth && typeof auth.signOut === "function") auth.signOut().catch(() => {});
      if (logoutStore) logoutStore();
    } catch (err) {}

    localStorage.clear();
    sessionStorage.clear();
    onLogout();
  };

  return (
    <div className="h-screen max-h-screen bg-[#06080F] text-slate-100 font-sans antialiased flex flex-col justify-between overflow-hidden relative selection:bg-indigo-500/20">
      {/* Background ambient glow */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden opacity-45">
        <div className="absolute -top-40 left-1/3 h-[450px] w-[550px] rounded-full bg-indigo-600/15 blur-[140px]" />
        <div className="absolute top-1/2 -right-20 h-[450px] w-[550px] rounded-full bg-purple-600/15 blur-[140px]" />
      </div>

      {/* Header */}
      <header className="relative z-30 shrink-0 border-b border-white/[0.06] bg-[#06080F]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 shadow-md shadow-indigo-900/30">
              <Sparkles size={18} className="text-white" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-base font-extrabold tracking-tight text-white">HireReady</span>
              <span className="rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-400 border border-indigo-500/20">
                AI
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3.5">
            <div className="flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-bold text-emerald-400">
              <Zap size={13} className="fill-emerald-400 text-emerald-400" />
              <span>{credits} Credits</span>
            </div>

            <div className="hidden sm:flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.02] py-1 pl-1.5 pr-3.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600/30 text-[11px] font-bold text-indigo-300 border border-indigo-500/30">
                {userInitial}
              </div>
              <span className="text-xs font-semibold text-slate-200 truncate max-w-[130px]">
                {userName}
              </span>
            </div>

            <button
              type="button"
              onClick={handleUserLogout}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] text-slate-400 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400 transition"
              title="Logout"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center px-6 sm:px-8 py-4">
        {/* Navigation Bar */}
        <div className="mb-6 flex shrink-0 items-center justify-start border-b border-white/[0.06] pb-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenProgress}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2 text-xs font-bold text-indigo-300 hover:bg-indigo-500/20 transition shadow-sm"
            >
              <TrendingUp size={14} /> My Progress
            </button>
            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/[0.06] hover:text-white transition"
            >
              <History size={14} /> History ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setShowBuyCredits(true)}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/[0.06] hover:text-white transition"
            >
              <CreditCard size={14} /> Buy Credits
            </button>
            <button
              type="button"
              onClick={() => setShowPaymentHistory(true)}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/[0.06] hover:text-white transition"
            >
              <Receipt size={14} /> Billing
            </button>
          </div>
        </div>

        {/* Feature Cards Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Card 1: Resume ATS Optimizer */}
          <section className="relative flex flex-col justify-between overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0B0E17]/85 p-7 backdrop-blur-xl shadow-2xl transition hover:border-blue-500/30">
            <div className="flex flex-1 flex-col justify-between space-y-5">
              <div className="flex items-center justify-between">
                <span className="rounded-md border border-blue-500/20 bg-blue-500/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-blue-400">
                  Step 1
                </span>
                <span className="text-xs font-medium text-slate-400">1 Credit / Scan</span>
              </div>

              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-blue-500/20 bg-blue-500/10 text-blue-400">
                  <FileText size={22} />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-white">Resume ATS Optimizer</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Extract match scores and targeted project fixes.</p>
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between space-y-4 pt-1">
                <label
                  className={`group relative flex min-h-[145px] flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed p-5 text-center transition ${
                    file
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : "border-white/10 bg-slate-950/40 hover:border-blue-500/40 hover:bg-blue-950/10"
                  }`}
                >
                  <input
                    type="file"
                    accept=".pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {file ? (
                    <>
                      <CheckCircle2 size={26} className="mb-2 text-emerald-400" />
                      <span className="max-w-[280px] truncate text-sm font-semibold text-emerald-300">
                        {file.name}
                      </span>
                      <span className="text-[11px] text-slate-400 mt-1">Click to replace file</span>
                    </>
                  ) : (
                    <>
                      <Upload size={26} className="mb-2 text-blue-400 transition-transform group-hover:-translate-y-0.5" />
                      <span className="text-sm font-semibold text-slate-200">
                        Click to upload PDF resume
                      </span>
                      <span className="text-[11px] text-slate-500 mt-1">PDF format up to 5MB</span>
                    </>
                  )}
                </label>

                <button
                  type="button"
                  onClick={handleCheckAts}
                  disabled={loadingAts || !file}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-blue-600 hover:bg-blue-500 py-3.5 text-xs font-bold uppercase tracking-wider text-white shadow-lg shadow-blue-950/50 disabled:cursor-not-allowed disabled:opacity-40 transition"
                >
                  {loadingAts ? (
                    <div className="flex items-center gap-2">
                      <DotWaveSpinner />
                      <span>Analyzing...</span>
                    </div>
                  ) : (
                    <>
                      Calculate ATS Match
                      <ArrowRight size={15} />
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>

          {/* Card 2: Smart Voice Interview */}
          <section className="relative flex flex-col justify-between overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0B0E17]/85 p-7 backdrop-blur-xl shadow-2xl transition hover:border-purple-500/30">
            <div className="flex flex-1 flex-col justify-between space-y-5">
              <div className="flex items-center justify-between">
                <span className="rounded-md border border-purple-500/20 bg-purple-500/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-purple-400">
                  Step 2
                </span>
                <span className="text-xs font-medium text-slate-400">3 Credits / Session</span>
              </div>

              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-purple-500/20 bg-purple-500/10 text-purple-400">
                  <Volume2 size={22} />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-white">Smart Voice Interview</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Low-latency real-time technical screening.</p>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="flex rounded-2xl border border-white/[0.06] bg-slate-950/70 p-1.5">
                <button
                  type="button"
                  onClick={() => setInterviewMode("standard")}
                  className={`flex-1 cursor-pointer py-2 rounded-xl text-xs font-bold transition ${
                    interviewMode === "standard"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Standard Topic
                </button>
                <button
                  type="button"
                  disabled={!cachedResumeText}
                  onClick={() => setInterviewMode("resume")}
                  className={`flex flex-1 items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition ${
                    !cachedResumeText
                      ? "cursor-not-allowed text-slate-600 opacity-40"
                      : interviewMode === "resume"
                      ? "cursor-pointer bg-indigo-600 text-white shadow-sm"
                      : "cursor-pointer text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <UserCheck size={14} />
                  From Resume
                </button>
              </div>

              {/* Focus & Difficulty Dropdowns */}
              <div className="grid grid-cols-2 gap-3.5 text-left">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Focus Target
                  </label>
                  {interviewMode === "resume" ? (
                    <div className="w-full truncate rounded-2xl border border-purple-500/30 bg-purple-500/10 px-4 py-2.5 text-xs font-semibold text-purple-300">
                      Resume Loaded
                    </div>
                  ) : (
                    <select
                      value={selectedTopic}
                      onChange={(e) => setSelectedTopic(e.target.value)}
                      className="w-full cursor-pointer rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs font-semibold text-slate-200 outline-none focus:border-indigo-500 transition"
                    >
                      <option value="MERN Stack">MERN Stack</option>
                      <option value="SDE Role">SDE Role</option>
                      <option value="System Design">System Design</option>
                      <option value="React & Frontend">React & Frontend</option>
                      <option value="Node.js & Microservices">Node.js & Backend</option>
                    </select>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Difficulty
                  </label>
                  <select
                    value={selectedDifficulty}
                    onChange={(e) => setSelectedDifficulty(e.target.value)}
                    className="w-full cursor-pointer rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs font-semibold text-slate-200 outline-none focus:border-purple-500 transition"
                  >
                    <option value="Easy">Easy (Junior)</option>
                    <option value="Medium">Medium (SDE-1/2)</option>
                    <option value="Hard">Hard (Senior/Staff)</option>
                  </select>
                </div>
              </div>

              {/* Company (optional) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Company (Optional)
                </label>
                <input
                  type="text"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="e.g. Google, Amazon"
                  maxLength={100}
                  className="w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs font-semibold text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-500 transition"
                />
              </div>

              {/* Use Recent Interview Trends toggle */}
              <label className="flex items-center gap-3 cursor-pointer select-none rounded-2xl border border-white/[0.06] bg-slate-950/70 px-4 py-3">
                <input
                  type="checkbox"
                  checked={useTrends}
                  onChange={(e) => setUseTrends(e.target.checked)}
                  className="accent-indigo-500 h-4 w-4 cursor-pointer rounded"
                />
                <div>
                  <span className="text-xs font-bold text-slate-200">Use Recent Interview Trends</span>
                  <p className="text-[10px] text-slate-500 mt-0.5">Generate questions inspired by recent community discussions</p>
                </div>
              </label>

              <button
                type="button"
                onClick={handleLaunchVoiceSession}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-indigo-500 hover:from-purple-500 hover:to-indigo-400 py-3.5 text-xs font-bold uppercase tracking-wider text-white shadow-lg shadow-purple-950/50 transition"
              >
                <Play size={14} className="fill-white" />
                Launch Voice Interview <ArrowRight size={15} />
              </button>
            </div>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 mx-auto w-full max-w-7xl pb-4 text-center text-xs text-slate-600">
        HireReady AI Platform · Intelligent Automated Technical Screening
      </footer>

      {/* ATS Evaluation Modal */}
      {atsResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md">
          <div className="relative w-full max-w-xl overflow-hidden rounded-3xl border border-white/10 bg-[#0C101A] p-7 shadow-2xl">
            <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center gap-2">
                <FileCheck size={18} className="text-emerald-400" />
                <span className="text-xs font-bold uppercase tracking-widest text-emerald-400">
                  ATS Evaluation Completed
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAtsResult(null)}
                className="cursor-pointer text-slate-400 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mb-5 flex items-center gap-5">
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-6 py-4 text-center">
                <span className="block text-[10px] font-bold uppercase text-emerald-300">Score</span>
                <span className="text-3xl font-black text-emerald-400">{atsResult.score}%</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{atsResult.summary}</p>
            </div>

            <div className="space-y-2.5 pt-2">
              <span className="flex items-center gap-1.5 text-xs font-bold uppercase text-amber-400">
                <Award size={15} /> Recommendations
              </span>
              <ul className="grid max-h-52 grid-cols-1 gap-2.5 overflow-y-auto pr-1">
                {Array.isArray(atsResult.improvements) ? (
                  atsResult.improvements.map((item, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs text-slate-300 leading-relaxed"
                    >
                      {typeof item === "string" ? item : item?.suggest || JSON.stringify(item)}
                    </li>
                  ))
                ) : (
                  <li className="rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs text-slate-300">
                    {atsResult.improvements}
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Refined Minimalist History Modal */}
      {showHistoryModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHistoryModal(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[80vh] flex flex-col rounded-2xl border border-slate-800 bg-[#0B0F17] shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800/80 bg-slate-900/30">
              <div className="flex items-center gap-2">
                <History size={16} className="text-slate-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Evaluation Session Log
                </h3>
                <span className="ml-1 text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">
                  {history.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X size={16} />
              </button>
            </div>

            {/* Session List */}
            <div className="p-4 space-y-2.5 overflow-y-auto flex-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-slate-800 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-slate-700">
              {Array.isArray(history) && history.length > 0 ? (
                history.map((session, idx) => {
                  const isCompleted = session.status === "completed";

                  return (
                    <div
                      key={session._id || idx}
                      className="group flex items-center justify-between rounded-xl border border-slate-800/60 bg-slate-900/40 hover:bg-slate-900/80 hover:border-slate-700/60 p-3.5 transition duration-150"
                    >
                      {/* Left: Metadata */}
                      <div className="space-y-1">
                        <span className="text-sm font-medium text-slate-200 block">
                          {session.topic?.length > 42
                            ? `${session.topic.substring(0, 42)}...`
                            : session.topic}
                        </span>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400">
                          <span>
                            {session.createdAt
                              ? new Date(session.createdAt).toLocaleDateString("en-US", {
                                  month: "numeric",
                                  day: "numeric",
                                  year: "numeric",
                                })
                              : "Recent"}
                          </span>
                          <span>•</span>
                          <span className="capitalize">{session.difficulty || "medium"}</span>
                          <span>•</span>
                          <span
                            className={`font-medium ${
                              isCompleted ? "text-emerald-400" : "text-amber-400"
                            }`}
                          >
                            {isCompleted ? "Completed" : "Incomplete"}
                          </span>
                        </div>
                      </div>

                      {/* Right: Score & Actions */}
                      <div className="flex items-center gap-3">
                        {typeof session.score === "number" && (
                          <div className="text-right">
                            <span className="text-xs font-semibold text-slate-200">
                              {session.score}%
                            </span>
                          </div>
                        )}

                        {isCompleted ? (
                          <button
                            type="button"
                            onClick={() => {
                              setShowHistoryModal(false);
                              onViewReport?.(session);
                            }}
                            className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800/60 hover:bg-slate-700 text-slate-200 px-3.5 py-1.5 text-xs font-medium transition"
                          >
                            View Report
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setShowHistoryModal(false);
                              onResumeInterview?.(session);
                            }}
                            className="cursor-pointer rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-1.5 text-xs font-medium transition flex items-center gap-1.5 shadow-sm"
                          >
                            <Play size={11} className="fill-current" />
                            Resume
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-12 text-center text-xs text-slate-500">
                  No past sessions recorded yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showBuyCredits && (
        <BuyCredits onClose={() => setShowBuyCredits(false)} showToast={showToast} />
      )}

      {showPaymentHistory && (
        <PaymentHistory onClose={() => setShowPaymentHistory(false)} />
      )}
    </div>
  );
}
import { useState, useEffect, useCallback, useRef } from "react";
import DashboardHome from "./DashboardHome";
import AdminDashboard from "./AdminDashboard";
import InterviewRoom from "./InterviewRoom";
import EvaluationReport from "./EvaluationReport";
import ProgressAnalytics from "./ProgressAnalytics";
import PrepDashboard from "./PrepDashboard";
import BuyCredits from "./BuyCredits";
import PaymentHistory from "./PaymentHistory";
import { AppShell, Button } from "./components/ui";
import AuthPage from "./AuthPage";
import { useAuthStore } from "./store/authStore";
import { auth } from "./firebase";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { authFetch } from "./config/api";
import { AiSpinner } from "./components/Spinners";
import ToastStack from "./components/Toast";

const TOAST_DURATION_MS = 4500;
const MAX_VISIBLE_TOASTS = 3;
// Statuses that can still be resumed ("active"/"abandoned" are legacy values).
const UNFINISHED_STATUSES = ["in_progress", "paused", "active", "abandoned"];

export default function App() {
  const [currentView, setCurrentView] = useState("dashboard"); // 'dashboard' | 'admin' | 'interview' | 'report' | 'progress' | 'prep'
  // Where "back" goes from the report (it can be opened from the dashboard or Skill Memory).
  const [reportReturnView, setReportReturnView] = useState("dashboard");
  const [interviewSession, setInterviewSession] = useState(null);
  const [interviewConfig, setInterviewConfig] = useState({
    topic: "MERN Stack",
    difficulty: "medium",
    sessionId: null,
    resumedSession: null,
  });
  const [sessionHistory, setSessionHistory] = useState([]);

  const { user, syncUser, logoutStore, loading, authError } = useAuthStore();

  // Most recent interview that can still take answers (history is newest-first).
  const unfinishedInterview = sessionHistory.find((session) =>
    UNFINISHED_STATUSES.includes(session.status)
  );

  // The role comes only from the server. (The server enforces admin access anyway;
  // this only decides which screen to show.)
  const isAdmin = user?.role === "admin";

  // Fetch full interview history from database
  const fetchUserHistory = useCallback(async () => {
    try {
      const res = await authFetch("/api/interviews/history");

      if (!res.ok) return;

      const data = await res.json();
      if (Array.isArray(data)) {
        setSessionHistory(data);
      } else if (Array.isArray(data?.history)) {
        setSessionHistory(data.history);
      } else if (Array.isArray(data?.interviews)) {
        setSessionHistory(data.interviews);
      }
    } catch (err) {
      console.warn("Failed to load interview history:", err);
    }
  }, []);

  useEffect(() => {
    // Firebase remembers the signed-in user across reloads; we sync with our
    // database every time (this also creates the account on first sign-in).
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        logoutStore();
        return;
      }

      const userData = await syncUser();
      if (!userData) {
        // Server refused (e.g. email already used by another account): sign out of
        // Firebase too, so the login page shows the reason and the user can retry.
        signOut(auth).catch(() => {});
        return;
      }

      setCurrentView(userData.role === "admin" ? "admin" : "dashboard");
      fetchUserHistory();
    });

    return () => unsubscribe();
  }, [syncUser, logoutStore, fetchUserHistory]);

  const handleLogout = async () => {
    try {
      if (auth) await signOut(auth);
    } catch (err) {
      console.warn("SignOut issue:", err);
    } finally {
      logoutStore();
      setSessionHistory([]);
      setCurrentView("dashboard");
      setInterviewSession(null);
    }
  };

  const handleStartInterview = (configOrTopic, difficulty) => {
    if (typeof configOrTopic === "object" && configOrTopic !== null) {
      setInterviewConfig({
        topic: configOrTopic.topic || "MERN Stack",
        difficulty: configOrTopic.difficulty || "medium",
        company: configOrTopic.company || "",
        useTrends: configOrTopic.useTrends || false,
        mode: configOrTopic.mode || "standard",
        skill: configOrTopic.skill || "",
        sessionId: null,
        resumedSession: null,
      });
    } else {
      setInterviewConfig({
        topic: configOrTopic || "MERN Stack",
        difficulty: difficulty || "medium",
        company: "",
        useTrends: false,
        sessionId: null,
        resumedSession: null,
      });
    }
    setCurrentView("interview");
  };

  const handleResumeInterview = (session) => {
    setInterviewConfig({
      topic: session.topic,
      difficulty: session.difficulty || "medium",
      sessionId: session._id,
      resumedSession: session,
    });
    setCurrentView("interview");
  };

  const handleViewReport = (session, returnView = "dashboard") => {
    setInterviewSession(session);
    setReportReturnView(returnView);
    setCurrentView("report");
  };

  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(0);

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(
    (message, type = "info") => {
      if (!message) return;
      toastIdRef.current += 1;
      const id = toastIdRef.current;
      setToasts((list) => [...list.slice(-(MAX_VISIBLE_TOASTS - 1)), { id, message, type }]);
      setTimeout(() => dismissToast(id), TOAST_DURATION_MS);
    },
    [dismissToast]
  );

  // Shared frame (sidebar, credits, account) for the main pages.
  const [showBuyCredits, setShowBuyCredits] = useState(false);
  const [showBilling, setShowBilling] = useState(false);
  const shell = {
    user,
    credits: user?.credits ?? 0,
    onNavigate: (view) => {
      fetchUserHistory();
      setCurrentView(view);
    },
    onBuyCredits: () => setShowBuyCredits(true),
    onBilling: () => setShowBilling(true),
    onLogout: () => {
      // Clears unsent drafts and other local data on shared computers.
      localStorage.clear();
      sessionStorage.clear();
      handleLogout();
    },
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <AiSpinner label="Loading HireReady…" size="lg" />
      </div>
    );
  }

  // Sign-in success is handled by onAuthStateChanged above.
  if (!user) {
    return <AuthPage serverError={authError} />;
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      {currentView === "admin" && (
        <AdminDashboard
          user={user}
          onLogout={handleLogout}
          onSwitchToUser={() => setCurrentView("dashboard")}
        />
      )}

      {currentView === "dashboard" && (
        <AppShell active="dashboard" shell={shell}>
          {isAdmin && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-ink px-4 py-2.5 text-[13px] text-white/85">
              <span className="truncate">Signed in as administrator</span>
              <button
                type="button"
                onClick={() => setCurrentView("admin")}
                className="shrink-0 cursor-pointer font-medium text-white underline-offset-2 hover:underline"
              >
                Open admin console →
              </button>
            </div>
          )}

          {unfinishedInterview && (
            <div className="mb-6 flex flex-col gap-3 rounded-xl border border-accent/30 bg-surface px-5 py-4 shadow-card sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-accent-strong">Unfinished interview</p>
                <p className="truncate text-sm text-ink">
                  {unfinishedInterview.topic?.startsWith?.("RESUME_DATA_STREAM:") ? "Resume interview" : unfinishedInterview.topic} · your
                  answers so far are saved
                </p>
              </div>
              <Button variant="accent" size="sm" onClick={() => handleResumeInterview(unfinishedInterview)}>
                Resume interview
              </Button>
            </div>
          )}

          <DashboardHome
            user={user}
            onStartInterview={handleStartInterview}
            onResumeInterview={handleResumeInterview}
            onViewReport={handleViewReport}
            onOpenPrep={() => setCurrentView("prep")}
            showToast={showToast}
            history={sessionHistory}
          />
        </AppShell>
      )}

      {currentView === "interview" && (
        <InterviewRoom
          topic={interviewConfig.topic}
          difficulty={interviewConfig.difficulty}
          company={interviewConfig.company}
          useTrends={interviewConfig.useTrends}
          mode={interviewConfig.mode}
          skill={interviewConfig.skill}
          sessionId={interviewConfig.sessionId}
          resumedSession={interviewConfig.resumedSession}
          onExit={() => {
            fetchUserHistory();
            setCurrentView(isAdmin ? "admin" : "dashboard");
          }}
          onFinished={(sessionData) => {
            setInterviewSession(sessionData);
            setReportReturnView("dashboard");
            fetchUserHistory();
            setCurrentView("report");
          }}
        />
      )}

      {currentView === "report" && (
        <EvaluationReport
          interview={interviewSession}
          onBack={() => {
            fetchUserHistory();
            setCurrentView(reportReturnView === "prep" ? "prep" : isAdmin ? "admin" : "dashboard");
          }}
        />
      )}

      {currentView === "prep" && (
        <AppShell active="prep" shell={shell}>
        <PrepDashboard
          onBack={() => setCurrentView("dashboard")}
          onStartPractice={(practice) =>
            handleStartInterview({
              topic: practice.topic,
              difficulty: practice.difficulty,
              mode: practice.mode || "skill_practice",
              skill: practice.skill,
            })
          }
          onOpenReport={(interview) => handleViewReport(interview, "prep")}
          showToast={showToast}
        />
        </AppShell>
      )}

      {currentView === "progress" && (
        <AppShell active="progress" shell={shell}>
          <ProgressAnalytics
            onBack={() => {
              fetchUserHistory();
              setCurrentView(isAdmin ? "admin" : "dashboard");
            }}
          />
        </AppShell>
      )}

      {showBuyCredits && <BuyCredits onClose={() => setShowBuyCredits(false)} showToast={showToast} />}
      {showBilling && <PaymentHistory onClose={() => setShowBilling(false)} />}
    </div>
  );
}
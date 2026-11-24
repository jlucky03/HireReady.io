import { useState, useEffect, useCallback } from "react";
import DashboardHome from "./DashboardHome";
import AdminDashboard from "./AdminDashboard";
import InterviewRoom from "./InterviewRoom";
import EvaluationReport from "./EvaluationReport";
import ProgressAnalytics from "./ProgressAnalytics";
import AuthPage from "./AuthPage";
import { useAuthStore } from "./store/authStore";
import { auth } from "./firebase";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { apiUrl } from "./config/api";
import { AiSpinner } from "./components/Spinners";

const ADMIN_EMAILS = [
  "sanodiyalucky@gmail.com",
  "admin@teampulse.com",
];

export default function App() {
  const [currentView, setCurrentView] = useState("dashboard"); // 'dashboard' | 'admin' | 'interview' | 'report' | 'progress'
  const [interviewSession, setInterviewSession] = useState(null);
  const [interviewConfig, setInterviewConfig] = useState({
    topic: "MERN Stack",
    difficulty: "medium",
    sessionId: null,
    resumedSession: null,
  });
  const [sessionHistory, setSessionHistory] = useState([]);

  const { user, fetchMe, logoutStore, loading } = useAuthStore();

  const isAdmin =
    user?.role === "admin" ||
    ADMIN_EMAILS.includes(user?.email?.toLowerCase()) ||
    ADMIN_EMAILS.includes(auth.currentUser?.email?.toLowerCase());

  // Fetch full interview history from database
  const fetchUserHistory = useCallback(async () => {
    try {
      let token = localStorage.getItem("token");
      if (!token || token === "null" || token === "undefined") {
        token = "dev-test-token-12345";
      }

      const res = await fetch(apiUrl("/api/interviews/history"), {
        headers: { Authorization: `Bearer ${token}` },
      });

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
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const token = await firebaseUser.getIdToken();
          localStorage.setItem("token", token);
          const userData = await fetchMe(token);

          if (
            userData?.role === "admin" ||
            ADMIN_EMAILS.includes(firebaseUser.email?.toLowerCase()) ||
            ADMIN_EMAILS.includes(userData?.email?.toLowerCase())
          ) {
            setCurrentView("admin");
          } else {
            setCurrentView("dashboard");
          }

          fetchUserHistory();
        } catch (e) {
          console.error("Token fetch error:", e);
          logoutStore();
        }
      } else {
        const token = localStorage.getItem("token");
        if (token && token !== "null" && token !== "undefined") {
          const userData = await fetchMe(token);
          if (
            userData?.role === "admin" ||
            ADMIN_EMAILS.includes(userData?.email?.toLowerCase())
          ) {
            setCurrentView("admin");
          } else {
            setCurrentView("dashboard");
          }
          fetchUserHistory();
        } else {
          logoutStore();
        }
      }
    });

    return () => unsubscribe();
  }, [fetchMe, logoutStore, fetchUserHistory]);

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

  const handleViewReport = (session) => {
    setInterviewSession(session);
    setCurrentView("report");
  };

  const handleOpenProgress = () => {
    setCurrentView("progress");
  };

  const showToast = (message, type = "info") => {
    console.log(`[Toast ${type}]: ${message}`);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#06080F] text-slate-100 flex items-center justify-center">
        <AiSpinner label="Loading HireReady AI..." size="lg" />
      </div>
    );
  }

  const token = localStorage.getItem("token");
  if (!user && (!token || token === "null" || token === "undefined")) {
    return (
      <AuthPage
        onLoginSuccess={async () => {
          const u = await fetchMe();
          if (
            u?.role === "admin" ||
            ADMIN_EMAILS.includes(u?.email?.toLowerCase())
          ) {
            setCurrentView("admin");
          } else {
            setCurrentView("dashboard");
          }
          fetchUserHistory();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#06080F] text-slate-100 font-sans antialiased">
      {currentView === "admin" && (
        <AdminDashboard
          user={user}
          onLogout={handleLogout}
          onSwitchToUser={() => setCurrentView("dashboard")}
        />
      )}

      {currentView === "dashboard" && (
        <div className="relative">
          {isAdmin && (
            <div className="bg-indigo-600/20 border-b border-indigo-500/30 px-4 py-1.5 flex items-center justify-between text-xs text-indigo-300">
              <span>Logged in as Admin ({user?.email})</span>
              <button
                type="button"
                onClick={() => setCurrentView("admin")}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-2.5 py-0.5 rounded-md text-[11px] cursor-pointer"
              >
                Go to Admin Dashboard →
              </button>
            </div>
          )}

          <DashboardHome
            user={user}
            onStartInterview={handleStartInterview}
            onResumeInterview={handleResumeInterview}
            onViewReport={handleViewReport}
            onOpenProgress={handleOpenProgress}
            onLogout={handleLogout}
            showToast={showToast}
            history={sessionHistory}
          />
        </div>
      )}

      {currentView === "interview" && (
        <InterviewRoom
          topic={interviewConfig.topic}
          difficulty={interviewConfig.difficulty}
          company={interviewConfig.company}
          useTrends={interviewConfig.useTrends}
          sessionId={interviewConfig.sessionId}
          resumedSession={interviewConfig.resumedSession}
          onExit={() => {
            fetchUserHistory();
            setCurrentView(isAdmin ? "admin" : "dashboard");
          }}
          onFinished={(sessionData) => {
            setInterviewSession(sessionData);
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
            setCurrentView(isAdmin ? "admin" : "dashboard");
          }}
        />
      )}

      {currentView === "progress" && (
        <ProgressAnalytics
          onBack={() => {
            fetchUserHistory();
            setCurrentView(isAdmin ? "admin" : "dashboard");
          }}
        />
      )}
    </div>
  );
}
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Trophy,
  BarChart3,
  TrendingUp,
  Target,
  CheckCircle,
  AlertTriangle,
} from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
} from "recharts";
import { apiUrl } from "./config/api";

export default function ProgressAnalytics({ onBack }) {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchAnalytics = async () => {
      try {
        let token = localStorage.getItem("token");
        if (!token || token === "null" || token === "undefined") {
          token = "dev-test-token-12345";
        }

        const res = await fetch(apiUrl("/api/interviews/analytics"), {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.message || "Failed to load analytics");
        }

        setAnalytics(data);
      } catch (err) {
        console.error(err);
        setError(err.message || "Failed to load analytics");
      } finally {
        setLoading(false);
      }
    };

    fetchAnalytics();
  }, []);

  const getScoreClass = (score) => {
    if (typeof score !== "number" || isNaN(score)) return "text-slate-400";
    if (score < 40) return "text-red-400";
    if (score < 70) return "text-amber-400";
    return "text-emerald-400";
  };

  const getStatusClass = (status) => {
    if (status === "completed") return "bg-emerald-500/10 text-emerald-300";
    if (status === "failed") return "bg-red-500/10 text-red-300";
    if (status === "evaluating") return "bg-blue-500/10 text-blue-300";
    return "bg-amber-500/10 text-amber-300";
  };

  const getScoreBadgeClass = (score) => {
    if (typeof score !== "number") return "bg-slate-700/30 text-slate-300";
    if (score < 40) return "bg-red-500/10 text-red-300";
    if (score < 70) return "bg-amber-500/10 text-amber-300";
    return "bg-emerald-500/10 text-emerald-300";
  };

  const safeAnalytics = useMemo(() => {
    const recentList = Array.isArray(analytics?.recentInterviews) ? analytics.recentInterviews : [];
    const progressList = Array.isArray(analytics?.progressOverTime) ? analytics.progressOverTime : [];
    const topicList = Array.isArray(analytics?.topicPerformance) ? analytics.topicPerformance : [];
    const weakList = Array.isArray(analytics?.weakAreas) ? analytics.weakAreas : [];

    const completedRecent = recentList.filter(
      (item) => item.status === "completed" && typeof item.score === "number"
    );

    const progressOverTime = progressList.filter(
      (item) => typeof item.score === "number"
    );

    const topicPerformance = topicList.filter(
      (item) => typeof item.averageScore === "number"
    );

    const weakAreas = weakList.filter(
      (item) => typeof item.averageScore === "number" && item.averageScore < 60
    );

    const latest = completedRecent[0]?.score ?? analytics?.latestScore ?? 0;
    const previous = completedRecent[1]?.score ?? null;
    const trend = previous === null || typeof latest !== "number" ? null : latest - previous;

    return {
      totalInterviews: analytics?.totalInterviews || recentList.length || 0,
      completedInterviews: analytics?.completedInterviews || completedRecent.length || 0,
      averageScore: analytics?.averageScore || 0,
      bestScore: analytics?.bestScore || 0,
      latestScore: latest,
      trend,
      progressOverTime,
      topicPerformance,
      weakAreas,
      recentInterviews: recentList,
    };
  }, [analytics]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <div className="text-slate-400 text-xs">Loading your progress...</div>
      </div>
    );
  }

  const hasCompleted = safeAnalytics.completedInterviews > 0;

  const statCards = [
    { label: "Total Attempts", value: safeAnalytics.totalInterviews, icon: BarChart3 },
    { label: "Completed", value: safeAnalytics.completedInterviews, icon: CheckCircle },
    {
      label: "Average Score",
      value: hasCompleted ? `${safeAnalytics.averageScore}%` : "-",
      icon: TrendingUp,
      num: hasCompleted ? safeAnalytics.averageScore : null,
    },
    {
      label: "Best Score",
      value: hasCompleted ? `${safeAnalytics.bestScore}%` : "-",
      icon: Trophy,
      num: hasCompleted ? safeAnalytics.bestScore : null,
    },
    {
      label: "Latest Score",
      value: hasCompleted ? `${safeAnalytics.latestScore}%` : "-",
      icon: Target,
      num: hasCompleted ? safeAnalytics.latestScore : null,
      trend: safeAnalytics.trend,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-white p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-black">My Progress</h1>
            <p className="text-slate-400 text-xs mt-1">
              Track your interview performance and weak areas.
            </p>
          </div>

          <button
            onClick={onBack}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition"
          >
            <ArrowLeft size={15} /> Back
          </button>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-300 p-4 rounded-xl text-xs">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {statCards.map((card) => {
            const Icon = card.icon;

            return (
              <div
                key={card.label}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-5"
              >
                <div className="flex items-center justify-between">
                  <div className="bg-indigo-500/10 p-2.5 rounded-xl">
                    <Icon size={18} className="text-indigo-400" />
                  </div>

                  {card.label === "Latest Score" && typeof card.trend === "number" && (
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                        card.trend > 0
                          ? "bg-emerald-500/10 text-emerald-300"
                          : card.trend < 0
                          ? "bg-red-500/10 text-red-300"
                          : "bg-slate-700/50 text-slate-300"
                      }`}
                    >
                      {card.trend > 0 ? `+${card.trend}%` : `${card.trend}%`}
                    </span>
                  )}
                </div>

                <p className="text-slate-400 text-[11px] uppercase font-bold mt-4">
                  {card.label}
                </p>
                <h2 className={`text-2xl font-black mt-1 ${getScoreClass(card.num)}`}>
                  {card.value}
                </h2>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h2 className="text-base font-bold mb-4">Progress Over Time</h2>
            {safeAnalytics.progressOverTime.length === 0 ? (
              <p className="text-slate-500 text-xs py-8 text-center">
                Complete interviews to see your progress trend.
              </p>
            ) : (
              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={safeAnalytics.progressOverTime}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="label" stroke="#94a3b8" />
                    <YAxis domain={[0, 100]} stroke="#94a3b8" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#020617",
                        border: "1px solid #334155",
                        borderRadius: "12px",
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="score"
                      stroke="#818cf8"
                      strokeWidth={3}
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h2 className="text-base font-bold mb-4">Topic-wise Performance</h2>
            {safeAnalytics.topicPerformance.length === 0 ? (
              <p className="text-slate-500 text-xs py-8 text-center">
                Topic metrics will appear after completed sessions.
              </p>
            ) : (
              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={safeAnalytics.topicPerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="topic" stroke="#94a3b8" />
                    <YAxis domain={[0, 100]} stroke="#94a3b8" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#020617",
                        border: "1px solid #334155",
                        borderRadius: "12px",
                      }}
                    />
                    <Bar dataKey="averageScore" fill="#22c55e" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h2 className="text-base font-bold mb-4">Recent Sessions</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="text-left py-3">Topic</th>
                  <th className="text-left py-3">Difficulty</th>
                  <th className="text-left py-3">Score</th>
                  <th className="text-left py-3">Status</th>
                  <th className="text-left py-3">Date</th>
                </tr>
              </thead>
              <tbody>
                {safeAnalytics.recentInterviews.map((item, idx) => (
                  <tr key={item._id || item.id || idx} className="border-b border-slate-800/70">
                    <td className="py-3 font-bold">{item.topic}</td>
                    <td className="py-3 text-slate-400 capitalize">{item.difficulty}</td>
                    <td className="py-3">
                      {item.score !== null && typeof item.score === "number" ? (
                        <span className={`px-2 py-0.5 rounded-lg font-bold ${getScoreBadgeClass(item.score)}`}>
                          {item.score}%
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="py-3">
                      <span className={`capitalize font-bold px-2 py-0.5 rounded-lg ${getStatusClass(item.status)}`}>
                        {item.status}
                      </span>
                    </td>
                    <td className="py-3 text-slate-400">{item.date || "Recent"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {safeAnalytics.recentInterviews.length === 0 && (
              <p className="text-slate-500 text-xs py-5 text-center">No interview records found.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
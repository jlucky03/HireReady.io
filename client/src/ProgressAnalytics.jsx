import { useEffect, useMemo, useState } from "react";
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
  Cell,
} from "recharts";
import { authFetch } from "./config/api";
import { AiSpinner } from "./components/Spinners";
import { Badge, Button, Card, EmptyState, Notice, PageTitle, StatTile } from "./components/ui";

// Chart colours from the 4-colour palette (index.css).
const CHART = {
  teal: "#0f6b5f",
  amber: "#c8862a",
  axis: "#737b78",
  grid: "#efece5",
  tooltip: { background: "#ffffff", border: "1px solid #e6e3db", borderRadius: 8, fontSize: 13, color: "#1c2321" },
};

export default function ProgressAnalytics({ onBack }) {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchAnalytics = async () => {
      try {

        const res = await authFetch("/api/interviews/analytics", {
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

  const statusTone = (status) =>
    status === "completed" ? "good" : status === "failed" ? "bad" : status === "evaluating" ? "brand" : "warn";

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
      <div className="py-24">
        <AiSpinner label="Loading your progress…" />
      </div>
    );
  }

  const hasCompleted = safeAnalytics.completedInterviews > 0;
  const trend = safeAnalytics.trend;

  return (
    <>
      <PageTitle
        eyebrow="Performance"
        title="Progress"
        description="How your interview scores change over time and by topic."
        actions={
          <Button variant="secondary" onClick={onBack}>
            Back to dashboard
          </Button>
        }
      />

      {error && (
        <Notice tone="bad" className="mb-6">
          {error}
        </Notice>
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatTile label="Interviews started" value={safeAnalytics.totalInterviews} />
        <StatTile label="Completed" value={safeAnalytics.completedInterviews} />
        <StatTile label="Average score" value={hasCompleted ? safeAnalytics.averageScore : "–"} detail="Out of 100" />
        <StatTile label="Best score" value={hasCompleted ? safeAnalytics.bestScore : "–"} detail="Out of 100" />
        <StatTile
          label="Latest score"
          value={hasCompleted ? safeAnalytics.latestScore : "–"}
          accent
          detail={
            typeof trend === "number"
              ? trend > 0
                ? `Up ${trend} on the previous one`
                : trend < 0
                  ? `Down ${Math.abs(trend)} on the previous one`
                  : "Same as the previous one"
              : "Needs two reports to compare"
          }
        />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Score over time" description="Each point is one completed interview.">
          {safeAnalytics.progressOverTime.length === 0 ? (
            <EmptyState title="No scores yet" text="Complete interviews to see your trend." />
          ) : (
            <div className="h-[260px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={safeAnalytics.progressOverTime} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="label" stroke={CHART.axis} tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis domain={[0, 100]} stroke={CHART.axis} tickLine={false} axisLine={false} fontSize={12} />
                  <Tooltip contentStyle={CHART.tooltip} />
                  <Line
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="score"
                    stroke={CHART.teal}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: CHART.teal, strokeWidth: 0 }}
                    activeDot={{ r: 5, fill: CHART.amber, strokeWidth: 0 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card title="Average by topic" description="Topics below 60 are highlighted.">
          {safeAnalytics.topicPerformance.length === 0 ? (
            <EmptyState title="No topic data yet" text="Topic averages appear after completed interviews." />
          ) : (
            <div className="h-[260px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={safeAnalytics.topicPerformance} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="topic" stroke={CHART.axis} tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis domain={[0, 100]} stroke={CHART.axis} tickLine={false} axisLine={false} fontSize={12} />
                  <Tooltip contentStyle={CHART.tooltip} cursor={{ fill: CHART.grid }} />
                  <Bar dataKey="averageScore" radius={[5, 5, 0, 0]} maxBarSize={48} isAnimationActive={false}>
                    {safeAnalytics.topicPerformance.map((item, i) => (
                      <Cell key={i} fill={item.averageScore < 60 ? CHART.amber : CHART.teal} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <Card title="Recent interviews" bodyClassName="pt-2">
        {safeAnalytics.recentInterviews.length === 0 ? (
          <EmptyState title="No interviews yet" text="Your sessions will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="py-2.5 pr-4 font-medium">Topic</th>
                  <th className="py-2.5 pr-4 font-medium">Level</th>
                  <th className="py-2.5 pr-4 font-medium">Score</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {safeAnalytics.recentInterviews.map((item, idx) => (
                  <tr key={item._id || item.id || idx}>
                    <td className="py-3 pr-4 font-medium text-ink">{item.topic}</td>
                    <td className="py-3 pr-4 capitalize text-ink-2">{item.difficulty}</td>
                    <td className="tabular py-3 pr-4 font-semibold text-ink">
                      {typeof item.score === "number" ? item.score : "–"}
                    </td>
                    <td className="py-3 pr-4">
                      <Badge tone={statusTone(item.status)} className="capitalize">
                        {item.status}
                      </Badge>
                    </td>
                    <td className="py-3 text-muted">{item.date || "Recent"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

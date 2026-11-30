import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, Database, LogOut, Radio, RefreshCcw, Save, Server, User } from "lucide-react";
import { authFetch } from "./config/api";
import { auth } from "./firebase";
import { useAuthStore } from "./store/authStore";
import { AiSpinner } from "./components/Spinners";
import { Badge, Button, Card, EmptyState, PageTitle, StatTile, Wordmark } from "./components/ui";
import { inputClass } from "./components/uiStyles";

const buildCreditInputMap = (usersData) => {
  const inputMap = {};
  if (Array.isArray(usersData)) {
    usersData.forEach((u) => {
      inputMap[u._id] = u.credits;
    });
  }
  return inputMap;
};

// All admin data in one round of requests. Throws if admin access is refused.
const requestAdminData = async (search) => {
  const [overviewRes, usersRes, failedRes, healthRes] = await Promise.all([
    authFetch("/api/admin/overview"),
    authFetch(`/api/admin/users?search=${encodeURIComponent(search)}`),
    authFetch("/api/admin/failed-interviews"),
    authFetch("/api/admin/health"),
  ]);
  const [overviewData, usersData, failedData, healthData] = await Promise.all([
    overviewRes.json(),
    usersRes.json(),
    failedRes.json(),
    healthRes.json(),
  ]);
  if (!overviewRes.ok) {
    throw new Error(overviewData.message || "Admin access failed.");
  }
  return { overviewData, usersData, failedData, healthData };
};

export default function AdminDashboard({ onLogout, onBack, onSwitchToUser }) {
  const { logoutStore } = useAuthStore();

  const [overview, setOverview] = useState(null);
  const [health, setHealth] = useState(null);
  const [users, setUsers] = useState([]);
  const [failedInterviews, setFailedInterviews] = useState([]);
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(true);
  const [usersLoading, setUsersLoading] = useState(false);
  const [savingUserId, setSavingUserId] = useState(null);
  const [creditInputs, setCreditInputs] = useState({});
  const [error, setError] = useState("");


  const handleLogoutClick = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    try {
      if (auth?.signOut) auth.signOut().catch(() => {});
    } catch {
      // Ignore sign-out errors; local state is cleared below.
    }

    logoutStore();
    localStorage.clear();
    sessionStorage.clear();

    const exitFn = onLogout || onBack;
    if (typeof exitFn === "function") {
      exitFn();
    } else {
      window.location.reload();
    }
  };

  const applyAdminData = useCallback(({ overviewData, usersData, failedData, healthData }) => {
    setOverview(overviewData);
    setUsers(Array.isArray(usersData) ? usersData : []);
    setFailedInterviews(Array.isArray(failedData) ? failedData : []);
    setHealth(healthData);
    setCreditInputs(buildCreditInputMap(usersData));
  }, []);

  // Refresh button: reload everything with the current search.
  const fetchAdminData = async () => {
    try {
      setLoading(true);
      setError("");
      applyAdminData(await requestAdminData(search));
    } catch (err) {
      setError(err.message || "Failed to load admin dashboard.");
    } finally {
      setLoading(false);
    }
  };

  const fetchAdminLiveStatus = async () => {
    try {

      const [overviewRes, failedRes] = await Promise.all([
        authFetch("/api/admin/overview"),
        authFetch("/api/admin/failed-interviews"),
      ]);

      const overviewData = await overviewRes.json();
      const failedData = await failedRes.json();

      if (overviewRes.ok) setOverview(overviewData);
      if (failedRes.ok) setFailedInterviews(Array.isArray(failedData) ? failedData : []);
    } catch (err) {
      console.error("Live admin status sync failed:", err.message);
    }
  };

  const searchUsers = async () => {
    try {
      setUsersLoading(true);

      const usersRes = await authFetch(`/api/admin/users?search=${encodeURIComponent(search)}`);
      const usersData = await usersRes.json();

      if (!usersRes.ok) throw new Error(usersData.message || "Failed to search users.");

      setUsers(Array.isArray(usersData) ? usersData : []);
      setCreditInputs(buildCreditInputMap(usersData));
    } catch (err) {
      alert(err.message || "Failed to search users.");
    } finally {
      setUsersLoading(false);
    }
  };

  const resetSearch = async () => {
    try {
      setSearch("");
      setUsersLoading(true);

      const usersRes = await authFetch("/api/admin/users");
      const usersData = await usersRes.json();

      if (!usersRes.ok) throw new Error(usersData.message || "Failed to reset users.");

      setUsers(Array.isArray(usersData) ? usersData : []);
      setCreditInputs(buildCreditInputMap(usersData));
    } catch (err) {
      alert(err.message || "Failed to reset search.");
    } finally {
      setUsersLoading(false);
    }
  };

  const retryFailedEvaluation = async (interviewId) => {
    try {
      const res = await authFetch(`/api/admin/failed-interviews/${interviewId}/retry`,
        {
          method: "POST",
        }
      );

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to retry evaluation.");

      setFailedInterviews((prev) => prev.filter((item) => item._id !== interviewId));
      setOverview((prev) => ({
        ...prev,
        failedInterviews: Math.max((prev?.failedInterviews || 1) - 1, 0),
        evaluatingInterviews: (prev?.evaluatingInterviews || 0) + 1,
      }));

      alert("Evaluation retry queued successfully.");
    } catch (err) {
      alert(err.message || "Failed to retry evaluation.");
    }
  };

  const updateCredits = async (userId) => {
    try {
      setSavingUserId(userId);
      const credits = Number(creditInputs[userId]);

      const res = await authFetch(`/api/admin/users/${userId}/credits`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ credits }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to update credits.");

      setUsers((prev) =>
        prev.map((u) => (u._id === userId ? { ...u, credits } : u))
      );
    } catch (err) {
      alert(err.message || "Failed to update credits.");
    } finally {
      setSavingUserId(null);
    }
  };

  // First load (loading starts as true, so no state is set before the requests).
  useEffect(() => {
    let cancelled = false;
    requestAdminData("")
      .then((data) => {
        if (!cancelled) applyAdminData(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Failed to load admin dashboard.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyAdminData]);

  useEffect(() => {
    if (!overview?.evaluatingInterviews) return;
    const interval = setInterval(() => {
      fetchAdminLiveStatus();
    }, 3000);
    return () => clearInterval(interval);
  }, [overview?.evaluatingInterviews]);

  const formatRevenue = (amount) => {
    const value = Number(amount || 0);
    return `₹${Math.round(value / 100)}`;
  };

  const healthItems = [
    { label: "API", value: health?.server || "unknown", icon: Server },
    { label: "MongoDB", value: health?.mongo || "unknown", icon: Database },
    { label: "Redis", value: health?.redis || "unknown", icon: Activity },
    { label: "RabbitMQ", value: health?.rabbitmq || "unknown", icon: Radio },
  ];

  const cards = [
    { label: "Users", value: overview?.totalUsers ?? 0 },
    { label: "Interviews", value: overview?.totalInterviews ?? 0 },
    { label: "Completed", value: overview?.completedInterviews ?? 0 },
    { label: "Scoring now", value: overview?.evaluatingInterviews ?? 0 },
    { label: "Failed", value: overview?.failedInterviews ?? 0 },
    { label: "Revenue", value: formatRevenue(overview?.totalRevenue) },
  ];

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <AiSpinner label="Loading admin console…" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
        <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-card">
          <div className="flex items-center gap-2.5 text-bad">
            <AlertTriangle size={20} />
            <h1 className="font-display text-xl font-semibold text-ink">Admin access failed</h1>
          </div>
          <p className="mt-3 text-sm text-ink-2">{error}</p>
          <div className="mt-5 flex gap-2">
            {onSwitchToUser && (
              <Button variant="secondary" onClick={onSwitchToUser}>
                Candidate view
              </Button>
            )}
            <Button variant="danger" onClick={handleLogoutClick}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const serviceOk = (value) => value === "connected" || value === "running" || value === "ok";

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <Wordmark />
            <Badge tone="accent">Admin</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overview?.evaluatingInterviews > 0 && (
              <span className="hidden items-center gap-1.5 text-[13px] text-brand sm:flex">
                <RefreshCcw size={14} className="animate-spin" /> Live updates
              </span>
            )}
            {onSwitchToUser && (
              <Button variant="secondary" size="sm" onClick={onSwitchToUser}>
                <User size={14} /> Candidate view
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={fetchAdminData}>
              <RefreshCcw size={14} /> Refresh
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogoutClick}>
              <LogOut size={14} /> Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8 lg:py-10">
        <PageTitle
          eyebrow="Operations"
          title="Admin console"
          description="Users, credits, failed evaluations and service health."
        />

        <section className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          {cards.map((card) => (
            <StatTile key={card.label} label={card.label} value={card.value} accent={card.label === "Failed" || card.label === "Revenue"} />
          ))}
        </section>

        <Card
          className="mb-6"
          title="Service health"
          description="API, database, cache and queue status."
          action={<Badge tone={health?.status === "ok" ? "good" : "warn"}>{health?.status || "unknown"}</Badge>}
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {healthItems.map((item) => {
              const Icon = item.icon;
              const ok = serviceOk(item.value);
              return (
                <div key={item.label} className="flex items-center gap-3 rounded-lg border border-line bg-sidebar px-4 py-3">
                  <Icon size={18} className="text-muted" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-ink">{item.label}</p>
                    <p className={`flex items-center gap-1.5 text-xs capitalize ${ok ? "text-good" : "text-warn"}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-good" : "bg-accent"}`} aria-hidden />
                      {item.value}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card title="User credits" description="Adjust credits for support or testing. Every change is audited.">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") searchUsers();
                }}
                placeholder="Search by name or email"
                className={inputClass}
              />
              <Button onClick={searchUsers}>Search</Button>
              <Button variant="secondary" onClick={resetSearch}>
                Reset
              </Button>
            </div>
            {usersLoading && <p className="mt-3 text-[13px] text-muted">Updating user list…</p>}

            <div className="mt-4 max-h-[440px] overflow-y-auto">
              {users.length === 0 ? (
                <EmptyState title="No users found" />
              ) : (
                <ul className="divide-y divide-line">
                  {users.map((u) => (
                    <li key={u._id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium text-ink">
                          {u.name || "Unnamed user"}
                          {u.role === "admin" && <Badge tone="accent">Admin</Badge>}
                        </p>
                        <p className="truncate text-xs text-muted">{u.email}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          aria-label={`Credits for ${u.email}`}
                          value={creditInputs[u._id] ?? 0}
                          onChange={(e) => setCreditInputs((prev) => ({ ...prev, [u._id]: e.target.value }))}
                          className={`${inputClass} tabular h-8 w-24`}
                        />
                        <Button size="sm" onClick={() => updateCredits(u._id)} disabled={savingUserId === u._id}>
                          <Save size={13} /> {savingUserId === u._id ? "Saving" : "Save"}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card title="Failed evaluations" description="Interviews whose scoring failed. Retrying is safe.">
            <div className="max-h-[500px] overflow-y-auto">
              {failedInterviews.length === 0 ? (
                <EmptyState title="Nothing has failed" text="Failed scoring jobs will appear here." />
              ) : (
                <ul className="divide-y divide-line">
                  {failedInterviews.map((item) => (
                    <li key={item._id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">
                          {item.topic?.length > 50 ? "Resume interview" : item.topic || "Interview"}
                        </p>
                        <p className="text-xs text-muted">{item.user?.email || "Unknown user"}</p>
                        <p className="mt-1 line-clamp-2 text-xs text-ink-2">
                          {typeof item.overallFeedback === "string"
                            ? item.overallFeedback
                            : item.overallFeedback?.text || "No failure details available."}
                        </p>
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => retryFailedEvaluation(item._id)} className="shrink-0">
                        <RefreshCcw size={13} /> Retry
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </section>
      </main>
    </div>
  );
}

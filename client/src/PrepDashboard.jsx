import { useEffect, useState } from "react";
import { ChevronDown, Loader2, Play, RefreshCw, X } from "lucide-react";
import { authFetch } from "./config/api";
import { AiSpinner } from "./components/Spinners";
import { Badge, Button, Card, EmptyState, Field, Notice, PageTitle, ScoreBar } from "./components/ui";
import { inputClass } from "./components/uiStyles";
import {
  EXPERIENCE_OPTIONS,
  KIND_LABELS,
  OVERRIDE_OPTIONS,
  TREND_LABELS,
  describeLoopSummary,
  formatChange,
  outcomeMeta,
  formToGoalsPayload,
  formatDaysAgo,
  formatPercent,
  goalsToForm,
  statusMeta,
  toggleFocusSkill,
} from "./utils/prepDisplay";

const INTERVIEW_CREDIT_COST = 3;

const fetchJson = async (path, options = {}) => {
  const headers = options.body ? { "Content-Type": "application/json" } : undefined;
  const res = await authFetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
};

const StatusBadge = ({ status }) => {
  const meta = statusMeta(status);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
};

// ── Practice plan ──
function PracticePlan({ plan, onPractise }) {
  const [showSkipped, setShowSkipped] = useState(false);
  if (!plan) return null;

  return (
    <div className="space-y-3">
      {plan.notes.map((note) => (
        <Notice key={note} tone="info">
          {note}
        </Notice>
      ))}

      {plan.items.map((item, i) => (
        <div
          key={item.skill}
          className={`rounded-lg border p-4 ${i === 0 ? "border-accent/35 bg-accent-tint/60" : "border-line bg-surface"}`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 gap-3">
              <span
                className={`tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${
                  i === 0 ? "bg-accent text-white" : "bg-subtle text-ink-2"
                }`}
              >
                {item.rank}
              </span>
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-ink">{item.name}</span>
                  <StatusBadge status={item.status} />
                  <span className="text-xs text-muted">{KIND_LABELS[item.kind]}</span>
                </div>
                <ul className="space-y-0.5 text-[13px] text-ink-2">
                  {item.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                {item.focusConcepts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-xs text-muted">Focus on</span>
                    {item.focusConcepts.map((concept) => (
                      <span key={concept} className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs text-ink-2">
                        {concept}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <Button
              size="sm"
              variant={i === 0 ? "accent" : "secondary"}
              onClick={() => onPractise(item.practice)}
              title={`Starts a ${item.practice.difficulty} interview on ${item.practice.topic} (${INTERVIEW_CREDIT_COST} credits)`}
              className="shrink-0 self-start"
            >
              <Play size={13} /> Practise · {item.practice.difficulty}
            </Button>
          </div>
        </div>
      ))}

      {plan.moreAvailable > 0 && (
        <p className="text-xs text-muted">{plan.moreAvailable} more item(s) will appear as you work through these.</p>
      )}

      {plan.excluded.length > 0 && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowSkipped((v) => !v)}
            className="flex cursor-pointer items-center gap-1 text-[13px] text-ink-2 hover:text-ink"
          >
            <ChevronDown size={15} className={`transition-transform ${showSkipped ? "rotate-180" : ""}`} /> Skipped skills (
            {plan.excluded.length})
          </button>
          {showSkipped && (
            <ul className="mt-2 space-y-1 pl-5 text-[13px] text-muted">
              {plan.excluded.map((e) => (
                <li key={e.skill}>
                  <span className="font-medium text-ink-2">{e.name}:</span> {e.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="text-xs text-muted">Each practice interview uses {INTERVIEW_CREDIT_COST} credits.</p>
    </div>
  );
}

// ── Learning loop: did practice help? ──
function PracticeResults({ loop, onPractise }) {
  if (!loop) return null;
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">{describeLoopSummary(loop.summary.all)}</p>

      {loop.retestDue.map((due) => (
        <div
          key={due.skill}
          className="flex flex-col gap-2 rounded-lg border border-accent/30 bg-accent-tint/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="text-[13px] text-ink">
            Retest due: you practised <span className="font-semibold">{due.name}</span> {formatDaysAgo(due.practisedAt)}.
          </span>
          <Button size="sm" variant="accent" onClick={() => onPractise(due.practice)}>
            <Play size={13} /> Retest
          </Button>
        </div>
      ))}

      {loop.practices.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="text-xs text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-medium">Skill</th>
                <th className="py-2 pr-3 font-medium">Before</th>
                <th className="py-2 pr-3 font-medium">Practice</th>
                <th className="py-2 pr-3 font-medium">Retest</th>
                <th className="py-2 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loop.practices.slice(0, 8).map((p) => {
                const meta = outcomeMeta(p.outcome);
                return (
                  <tr key={p.interviewId}>
                    <td className="py-2.5 pr-3">
                      <span className="block font-medium text-ink">{p.name}</span>
                      <span className="text-xs text-muted">
                        {formatDaysAgo(p.practisedAt)}
                        {p.fromPlan ? ` · plan #${p.planRank}` : ""}
                      </span>
                    </td>
                    <td className="tabular py-2.5 pr-3 text-ink-2">
                      {p.baseline ? p.baseline.level : "–"}
                      {p.baseline?.source === "practice_session" && <span className="text-xs text-muted"> (first)</span>}
                    </td>
                    <td className="tabular py-2.5 pr-3 text-ink-2">{p.sessionScore ?? "–"}</td>
                    <td className="tabular py-2.5 pr-3 text-ink-2">{p.retest ? p.retest.score : "–"}</td>
                    <td className="py-2.5">
                      <Badge tone={meta.tone}>
                        {meta.label} {formatChange(p.delta)}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {loop.notes.map((note) => (
        <p key={note} className="text-[13px] text-muted">
          {note}
        </p>
      ))}
      <p className="text-xs leading-relaxed text-muted">{loop.caveat}</p>
    </div>
  );
}

// ── Skill list ──
function SkillList({ skills, busySkill, onShowEvidence, onOverride }) {
  if (!skills.length) {
    return <EmptyState title="No skill evidence yet" text="Complete an interview and your skills will appear here." />;
  }
  return (
    <ul className="divide-y divide-line">
      {skills.map((s) => {
        const meta = statusMeta(s.status);
        return (
          <li key={s.skill} className="py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-ink">{s.name}</span>
                <StatusBadge status={s.status} />
                {s.trend && <span className="text-xs text-muted">{TREND_LABELS[s.trend]}</span>}
              </div>
              <span className="tabular font-display text-lg font-semibold text-ink">
                {s.level}
                <span className="text-xs font-normal text-muted">/100</span>
              </span>
            </div>
            <ScoreBar value={s.level} tone={meta.tone} className="mt-2" />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                Confidence {formatPercent(s.confidence)} · {s.evidenceCount} answer(s) in {s.interviewCount} interview(s) · last{" "}
                {formatDaysAgo(s.lastEvidenceAt)}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => onShowEvidence(s)} className="h-7 px-2">
                  Why?
                </Button>
                <select
                  value={s.userOverride?.status || ""}
                  disabled={busySkill === s.skill}
                  onChange={(e) => onOverride(s.skill, e.target.value)}
                  className="h-7 cursor-pointer rounded-md border border-line-strong bg-surface px-1.5 text-xs text-ink-2 outline-none focus:border-brand"
                  aria-label={`Your view on ${s.name}`}
                >
                  <option value="">No correction</option>
                  {OVERRIDE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {s.userOverride && (
              <p className="mt-1.5 text-xs text-brand">
                Your correction: {OVERRIDE_OPTIONS.find((o) => o.value === s.userOverride.status)?.label}. The status still shows
                what your answers show.
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ── Evidence drawer: "why does the system think this?" ──
function EvidencePanel({ panel, rules, onClose, onOpenReport }) {
  if (!panel) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/30 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="h-full w-full max-w-lg overflow-y-auto border-l border-line bg-surface p-6 shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-display text-xl font-semibold text-ink">Evidence for {panel.name}</h3>
          <button type="button" onClick={onClose} className="cursor-pointer rounded-md p-1 text-muted hover:bg-subtle hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {panel.loading && <AiSpinner label="Loading evidence…" size="sm" />}
        {panel.error && <Notice tone="bad">{panel.error}</Notice>}
        {panel.data && (
          <div className="space-y-3">
            <p className="text-[13px] leading-relaxed text-muted">
              The level is a weighted average of these answers. Harder and more recent answers count more (weight halves every{" "}
              {rules.recencyHalfLifeDays} days); answers without verified evidence count half. A status needs at least{" "}
              {rules.minEvidence} answers.
            </p>
            {panel.data.evidence.map((e) => (
              <div key={`${e.interviewId}-${e.questionIndex}`} className="rounded-lg border border-line p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-ink">
                    {e.topic} · Q{e.questionIndex + 1} · <span className="capitalize">{e.difficulty}</span>
                  </span>
                  <span className="tabular font-display text-lg font-semibold text-ink">{e.score}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span>
                    {formatDaysAgo(e.occurredAt)} · weight {e.weight}
                    {e.evidenceMissing && e.quality !== "no_answer" ? " · unverified" : ""}
                  </span>
                  <button type="button" onClick={() => onOpenReport(e.interviewId)} className="cursor-pointer font-medium text-brand hover:underline">
                    Open report →
                  </button>
                </div>
                {e.missingConcepts.length > 0 && <p className="mt-1.5 text-xs text-warn">Missed: {e.missingConcepts.join(", ")}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Goals form ──
function GoalsForm({ form, catalog, saving, error, onChange, onSave }) {
  if (!form) return null;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Field label="Target role">
        <input className={inputClass} maxLength={100} value={form.targetRole} onChange={(e) => onChange({ targetRole: e.target.value })} placeholder="e.g. Backend developer" />
      </Field>
      <Field label="Target companies" hint="Comma separated, up to 5.">
        <input className={inputClass} value={form.targetCompanies} onChange={(e) => onChange({ targetCompanies: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Interview date">
          <input type="date" className={inputClass} value={form.interviewDate} onChange={(e) => onChange({ interviewDate: e.target.value })} />
        </Field>
        <Field label="Experience">
          <select className={inputClass} value={form.experienceLevel} onChange={(e) => onChange({ experienceLevel: e.target.value })}>
            {EXPERIENCE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="space-y-2">
        <span className="block text-[13px] font-medium text-ink-2">Focus skills</span>
        <div className="flex flex-wrap gap-1.5">
          {catalog.map((skill) => {
            const selected = form.focusSkills.includes(skill.key);
            return (
              <button
                type="button"
                key={skill.key}
                onClick={() => onChange({ focusSkills: toggleFocusSkill(form.focusSkills, skill.key) })}
                aria-pressed={selected}
                className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  selected ? "border-brand bg-brand text-white" : "border-line-strong bg-surface text-ink-2 hover:border-brand/50"
                }`}
              >
                {skill.name}
              </button>
            );
          })}
        </div>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <Button type="submit" disabled={saving} className="w-full">
        {saving && <Loader2 size={14} className="animate-spin" />} Save goals
      </Button>
    </form>
  );
}

export default function PrepDashboard({ onStartPractice, onOpenReport, showToast = () => {} }) {
  const [profile, setProfile] = useState(null);
  const [plan, setPlan] = useState(null);
  const [learningLoop, setLearningLoop] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [goalsForm, setGoalsForm] = useState(null);
  const [goalsError, setGoalsError] = useState("");
  const [busy, setBusy] = useState(""); // "goals" | "rebuild" | a skill key
  const [evidencePanel, setEvidencePanel] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchJson("/api/prep/profile"),
      fetchJson("/api/prep/recommendations"),
      fetchJson("/api/prep/learning-loop"),
    ])
      .then(([profileData, planData, loopData]) => {
        if (cancelled) return;
        setProfile(profileData);
        setPlan(planData);
        setLearningLoop(loopData);
        setGoalsForm((form) => form ?? goalsToForm(profileData.goals));
        setLoadError("");
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // After any change the plan is fetched again (it depends on goals, corrections and evidence).
  const refreshPlan = async () => {
    try {
      setPlan(await fetchJson("/api/prep/recommendations"));
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const saveGoals = async () => {
    const { payload, error } = formToGoalsPayload(goalsForm);
    setGoalsError(error || "");
    if (error) return;
    setBusy("goals");
    try {
      const updated = await fetchJson("/api/prep/profile/goals", { method: "PUT", body: JSON.stringify(payload) });
      setProfile(updated);
      setGoalsForm(goalsToForm(updated.goals));
      await refreshPlan();
      showToast("Goals saved. Your plan has been updated.", "success");
    } catch (err) {
      setGoalsError(err.message);
    } finally {
      setBusy("");
    }
  };

  const setOverride = async (skill, status) => {
    setBusy(skill);
    try {
      const updated = await fetchJson(
        `/api/prep/skills/${skill}/override`,
        status ? { method: "PUT", body: JSON.stringify({ status }) } : { method: "DELETE" }
      );
      setProfile(updated);
      await refreshPlan();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      setBusy("");
    }
  };

  const rebuild = async () => {
    setBusy("rebuild");
    try {
      const result = await fetchJson("/api/prep/rebuild", { method: "POST" });
      setProfile(result.profile);
      await refreshPlan();
      showToast(`Rebuilt from ${result.interviewCount} interview(s), ${result.evidenceCount} answer(s).`, "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      setBusy("");
    }
  };

  const showEvidence = async (skill) => {
    setEvidencePanel({ name: skill.name, loading: true });
    try {
      const data = await fetchJson(`/api/prep/skills/${skill.skill}/evidence`);
      setEvidencePanel({ name: skill.name, data });
    } catch (err) {
      setEvidencePanel({ name: skill.name, error: err.message });
    }
  };

  const openReport = async (interviewId) => {
    try {
      onOpenReport(await fetchJson(`/api/interviews/${interviewId}`));
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  return (
    <>
      <PageTitle
        eyebrow="Preparation memory"
        title="Skill memory"
        description="What your answers show about each skill, what to practise next, and whether practice is working."
        actions={
          <Button
            variant="secondary"
            onClick={rebuild}
            disabled={busy === "rebuild" || !profile}
            title="Recalculate your skills from all your completed interviews"
          >
            <RefreshCw size={15} className={busy === "rebuild" ? "animate-spin" : ""} /> Recalculate
          </Button>
        }
      />

      {loadError ? (
        <div className="mx-auto max-w-md">
          <Notice tone="bad">
            <p>Could not load your skill memory: {loadError}</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => setReloadKey((k) => k + 1)}>
              Try again
            </Button>
          </Notice>
        </div>
      ) : !profile ? (
        <div className="py-24">
          <AiSpinner label="Loading your skill memory…" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card title="Your practice plan" description="Ranked by need. Every item says why it is there.">
              <PracticePlan plan={plan} onPractise={onStartPractice} />
            </Card>
            <Card title="Did practice help?" description="Before, practice and retest scores for each practice session.">
              <PracticeResults loop={learningLoop} onPractise={onStartPractice} />
            </Card>
            <Card title="Skills" description="Weakest first. Tap “Why?” to see the answers behind a score.">
              <SkillList skills={profile.skills} busySkill={busy} onShowEvidence={showEvidence} onOverride={setOverride} />
            </Card>
          </div>
          <div className="space-y-6">
            <Card title="Your goals" description="Goals change what the plan puts first.">
              <GoalsForm
                form={goalsForm}
                catalog={profile.skillCatalog || []}
                saving={busy === "goals"}
                error={goalsError}
                onChange={(patch) => setGoalsForm((form) => ({ ...form, ...patch }))}
                onSave={saveGoals}
              />
            </Card>
            <Card title="How this works">
              <ul className="space-y-2.5 text-[13px] leading-relaxed text-ink-2">
                <li>Every graded answer is one piece of evidence for one skill.</li>
                <li>
                  A skill needs at least {profile.rules.minEvidence} answers before it gets a status, so one bad answer never
                  labels you weak.
                </li>
                <li>
                  Strong is {profile.rules.strongAt}+ and needs work is below {profile.rules.weakBelow}. Recent and harder answers
                  count more; older ones fade (half every {profile.rules.recencyHalfLifeDays} days).
                </li>
                <li>Your corrections are shown next to the evidence; they never change it.</li>
                <li>The plan is rule-based: no AI decides what you practise.</li>
              </ul>
            </Card>
          </div>
        </div>
      )}

      <EvidencePanel
        panel={evidencePanel}
        rules={profile?.rules || {}}
        onClose={() => setEvidencePanel(null)}
        onOpenReport={(id) => {
          setEvidencePanel(null);
          openReport(id);
        }}
      />
    </>
  );
}

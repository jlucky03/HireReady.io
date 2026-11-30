// Display helpers for the Skill Memory dashboard (pure, unit-tested in test/prepDisplay.test.js).

// tone = Badge/ScoreBar tone from the 4-colour palette (teal good, amber needs work).
export const STATUS_META = {
  weak: { label: "Needs work", tone: "bad" },
  developing: { label: "Developing", tone: "warn" },
  strong: { label: "Strong", tone: "good" },
  insufficient_evidence: { label: "Not enough evidence", tone: "neutral" },
  untested: { label: "Not tested yet", tone: "brand" },
};

export const KIND_LABELS = {
  fix_weakness: "Fix a weakness",
  build_up: "Build it up",
  gather_evidence: "Test this skill",
  maintain: "Refresher",
};

export const TREND_LABELS = {
  improving: "↑ Improving",
  declining: "↓ Declining",
  stable: "→ Stable",
};

export const OVERRIDE_OPTIONS = [
  { value: "confident", label: "I'm confident in this" },
  { value: "needs_practice", label: "I want more practice" },
  { value: "not_relevant", label: "Not relevant to me" },
];

export const EXPERIENCE_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "student", label: "Student" },
  { value: "fresher", label: "Fresher" },
  { value: "junior", label: "Junior (0–2 yrs)" },
  { value: "mid", label: "Mid (2–5 yrs)" },
  { value: "senior", label: "Senior (5+ yrs)" },
];

export const MAX_COMPANIES = 5;
export const MAX_FOCUS_SKILLS = 10;

export const statusMeta = (status) => STATUS_META[status] || STATUS_META.insufficient_evidence;

export const formatPercent = (fraction) => `${Math.round((Number(fraction) || 0) * 100)}%`;

/** "today", "1 day ago", "12 days ago" (null-safe). */
export const formatDaysAgo = (date, now = new Date()) => {
  if (!date) return "";
  const days = Math.floor((new Date(now) - new Date(date)) / (24 * 60 * 60 * 1000));
  if (!Number.isFinite(days) || days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
};

/** Server goals → editable form values. */
export const goalsToForm = (goals = {}) => ({
  targetRole: goals.targetRole || "",
  targetCompanies: (goals.targetCompanies || []).join(", "),
  interviewDate: goals.interviewDate ? String(goals.interviewDate).slice(0, 10) : "",
  experienceLevel: goals.experienceLevel || "",
  focusSkills: [...(goals.focusSkills || [])],
});

/** Form values → API payload, with the same limits the server enforces. */
export const formToGoalsPayload = (form) => {
  const companies = [
    ...new Set(
      String(form.targetCompanies || "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
    ),
  ];
  if (companies.length > MAX_COMPANIES) {
    return { error: `Please list at most ${MAX_COMPANIES} companies.` };
  }
  if (companies.some((c) => c.length > 60)) {
    return { error: "Company names must be 60 characters or fewer." };
  }
  const targetRole = String(form.targetRole || "").trim();
  if (targetRole.length > 100) return { error: "Target role must be 100 characters or fewer." };
  if ((form.focusSkills || []).length > MAX_FOCUS_SKILLS) {
    return { error: `Pick at most ${MAX_FOCUS_SKILLS} focus skills.` };
  }
  return {
    payload: {
      targetRole,
      targetCompanies: companies,
      interviewDate: form.interviewDate || null,
      experienceLevel: form.experienceLevel || "",
      focusSkills: [...new Set(form.focusSkills || [])],
    },
  };
};

/** Adds or removes a focus skill, respecting the maximum. */
export const toggleFocusSkill = (selected, key) => {
  if (selected.includes(key)) return selected.filter((k) => k !== key);
  if (selected.length >= MAX_FOCUS_SKILLS) return selected;
  return [...selected, key];
};

// ── Learning loop ("Did practice help?") ──
export const OUTCOME_META = {
  improved: { label: "Improved", tone: "good" },
  no_change: { label: "No clear change", tone: "neutral" },
  declined: { label: "Declined", tone: "bad" },
  awaiting_retest: { label: "Waiting for retest", tone: "warn" },
  no_evidence: { label: "No evidence", tone: "neutral" },
};

export const outcomeMeta = (outcome) => OUTCOME_META[outcome] || OUTCOME_META.no_evidence;

/** "+12", "−5", "0" for a score change (null → ""). */
export const formatChange = (delta) => {
  if (delta === null || delta === undefined) return "";
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return "0";
};

/** One-line summary of a learning-loop summary block. */
export const describeLoopSummary = (s) => {
  if (!s || !s.sessions) return "No practice sessions yet.";
  const base = `${s.sessions} practice session${s.sessions === 1 ? "" : "s"}, ${s.measured} retested`;
  if (!s.measured) return `${base}.`;
  return `${base}: ${s.improved} improved, ${s.noChange} no clear change, ${s.declined} declined (average ${formatChange(s.meanChange)} points).`;
};

// Shared class strings and helpers (kept out of ui.jsx so that file only exports components).

export const inputClass =
  "h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-muted outline-none focus:border-brand focus:ring-2 focus:ring-brand/15";

export const textareaClass =
  "w-full rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted outline-none focus:border-brand focus:ring-2 focus:ring-brand/15";

/** Tone for a 0–100 score, used consistently across screens. */
export const scoreTone = (score) => (score == null ? "neutral" : score >= 70 ? "good" : score >= 45 ? "warn" : "bad");

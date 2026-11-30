// Pure statistics over AiCallLog rows (no database access) — easy to unit test
// and reusable by the report script and, later, the admin dashboard.

/** Nearest-rank percentile (p in 0..100). Returns null for an empty list. */
export const percentile = (values, p) => {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
};

/**
 * Pricing is configuration, never hard-coded: prices change and must be taken
 * from the provider's pricing page. Shape: { "<model>": { inputPer1M, outputPer1M } } in USD.
 */
export const parsePricing = (json) => {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

/** Cost of one call in USD, or null when the model has no configured price or no token data. */
export const callCostUsd = (call, pricing) => {
  const price = pricing?.[call.model];
  if (!price || call.promptTokens == null || call.completionTokens == null) return null;
  return (
    (call.promptTokens * Number(price.inputPer1M) + call.completionTokens * Number(price.outputPer1M)) /
    1_000_000
  );
};

const sum = (values) => values.reduce((total, v) => total + (Number(v) || 0), 0);
const round = (value, digits = 2) =>
  value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits;

const summarizeGroup = (calls, pricing) => {
  const latencies = calls.map((c) => c.latencyMs);
  const costs = calls.map((c) => callCostUsd(c, pricing));
  const pricedCosts = costs.filter((c) => c != null);
  const count = calls.length;
  return {
    calls: count,
    successRate: count ? round(calls.filter((c) => c.status === "success").length / count, 4) : null,
    timeoutRate: count ? round(calls.filter((c) => c.status === "timeout").length / count, 4) : null,
    errorRate: count ? round(calls.filter((c) => c.status === "error").length / count, 4) : null,
    fallbackRate: count ? round(calls.filter((c) => c.outcome === "fallback").length / count, 4) : null,
    invalidOutputRate: count ? round(calls.filter((c) => c.outcome === "invalid_output").length / count, 4) : null,
    retriedCalls: calls.filter((c) => (c.attempts || 1) > 1).length,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    avgLatencyMs: count ? round(sum(latencies) / count, 0) : null,
    promptTokens: sum(calls.map((c) => c.promptTokens)),
    completionTokens: sum(calls.map((c) => c.completionTokens)),
    totalTokens: sum(calls.map((c) => c.totalTokens)),
    avgTotalTokens: count ? round(sum(calls.map((c) => c.totalTokens)) / count, 0) : null,
    // Cost only over calls whose model has a configured price.
    costUsd: pricedCosts.length ? round(sum(pricedCosts), 6) : null,
    pricedCalls: pricedCosts.length,
  };
};

const groupBy = (items, keyFn) =>
  items.reduce((groups, item) => {
    const key = keyFn(item);
    (groups[key] ||= []).push(item);
    return groups;
  }, {});

/**
 * @returns {{ overall, byFeature: Array, perInterview }}
 * perInterview: averages over interviews that have at least one linked call.
 * "evaluation*" tokens/cost approximate the cost of producing one report.
 */
export const summarizeAiCalls = (calls, pricing = {}) => {
  const byFeature = Object.entries(groupBy(calls, (c) => c.feature))
    .map(([feature, group]) => ({ feature, ...summarizeGroup(group, pricing) }))
    .sort((a, b) => b.calls - a.calls);

  const interviewGroups = Object.values(
    groupBy(calls.filter((c) => c.interviewId), (c) => String(c.interviewId))
  );
  const interviewTotals = interviewGroups.map((group) => {
    const evaluationCalls = group.filter((c) => c.feature === "evaluation");
    const costs = group.map((c) => callCostUsd(c, pricing));
    const evaluationCosts = evaluationCalls.map((c) => callCostUsd(c, pricing));
    return {
      calls: group.length,
      totalTokens: sum(group.map((c) => c.totalTokens)),
      evaluationTokens: sum(evaluationCalls.map((c) => c.totalTokens)),
      costUsd: costs.every((c) => c != null) ? sum(costs) : null,
      evaluationCostUsd:
        evaluationCalls.length && evaluationCosts.every((c) => c != null) ? sum(evaluationCosts) : null,
    };
  });

  const avgOf = (key) => {
    const values = interviewTotals.map((t) => t[key]).filter((v) => v != null);
    return values.length ? sum(values) / values.length : null;
  };

  return {
    overall: summarizeGroup(calls, pricing),
    byFeature,
    perInterview: {
      interviews: interviewTotals.length,
      avgCalls: round(avgOf("calls"), 1),
      avgTotalTokens: round(avgOf("totalTokens"), 0),
      avgEvaluationTokens: round(avgOf("evaluationTokens"), 0),
      avgCostUsd: round(avgOf("costUsd"), 6),
      avgEvaluationCostUsd: round(avgOf("evaluationCostUsd"), 6),
    },
  };
};

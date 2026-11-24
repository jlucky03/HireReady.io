// ── Tavily Search integration for recent interview trend context ──
// Returns structured search results to enrich Q1 generation.
// Falls back to empty array on any failure — never blocks interview flow.

const TAVILY_API_URL = "https://api.tavily.com/search";
const TAVILY_TIMEOUT_MS = 5000;

const PREFERRED_DOMAINS = [
  "reddit.com",
  "leetcode.com",
  "glassdoor.com",
  "teamblind.com",
  "geeksforgeeks.org",
];

/**
 * Fetch recent interview discussions from Tavily Search API.
 * @param {{ role: string, company?: string, mode?: string, difficulty?: string }} params
 * @returns {Promise<Array<{ title: string, snippet: string, url: string, source: string }>>}
 */
export async function fetchInterviewTrends({ role, company, mode, difficulty }) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    console.warn("interviewTrendService: TAVILY_API_KEY not set — skipping trend search.");
    return [];
  }

  // Build a focused search query
  const parts = [];
  if (company) parts.push(company);
  parts.push(role);
  if (mode === "resume") parts.push("resume screening");
  parts.push("interview questions experiences");
  if (difficulty) parts.push(difficulty);
  parts.push(new Date().getFullYear().toString());

  const query = parts.join(" ");

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TAVILY_TIMEOUT_MS);

    const response = await fetch(TAVILY_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        include_domains: PREFERRED_DOMAINS,
        max_results: 5,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      console.warn(`interviewTrendService: Tavily returned HTTP ${response.status}`);
      return [];
    }

    const data = await response.json();
    const results = Array.isArray(data.results) ? data.results : [];

    return results.map((r) => ({
      title: r.title || "",
      snippet: (r.content || r.snippet || "").slice(0, 300),
      url: r.url || "",
      source: r.source || new URL(r.url || "https://unknown").hostname,
    }));
  } catch (err) {
    if (err.name === "AbortError") {
      console.warn("interviewTrendService: Tavily request timed out.");
    } else {
      console.warn("interviewTrendService: Tavily request failed —", err.message);
    }
    return [];
  }
}

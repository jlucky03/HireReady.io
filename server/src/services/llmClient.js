// The ONLY place the app talks to the LLM provider (Groq).
// Every call gets a real timeout, a visible retry policy and one AiCallLog row.

import Groq from "groq-sdk";
import AiCallLog from "../models/AiCallLog.js";

export const DEFAULT_MODEL = () => process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const DEFAULT_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 25_000;
const DEFAULT_MAX_ATTEMPTS = 2; // 1 try + 1 retry for transient failures
const RETRY_BASE_DELAY_MS = 600;
const ERROR_MESSAGE_MAX_CHARS = 200;

let client = null;
const getClient = () => {
  if (!client) {
    if (!process.env.GROQ_API_KEY) {
      const err = new Error("GROQ_API_KEY is missing from the server configuration.");
      err.errorType = "config_error";
      throw err;
    }
    // maxRetries: 0 — retries are done below so they can be counted and logged.
    client = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });
  }
  return client;
};

/** Classify a provider error into a small, stable set of types. */
export const classifyError = (err) => {
  if (err?.errorType) return err.errorType;
  if (err instanceof Groq.APIUserAbortError || err?.name === "AbortError") return "timeout";
  if (err instanceof Groq.APIConnectionTimeoutError) return "timeout";
  const status = Number(err?.status);
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  if (status >= 400) return "client_error";
  return "network_error";
};

// Timeouts are NOT retried: a second 25s wait is worse for the user than a clear error.
export const isRetryable = (errorType) =>
  ["rate_limited", "server_error", "network_error"].includes(errorType);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const writeLog = async (entry) => {
  try {
    const doc = await AiCallLog.create(entry);
    return doc._id;
  } catch (err) {
    // Monitoring must never break the feature itself.
    console.warn("AI call log could not be saved:", err.message);
    return null;
  }
};

/**
 * @param {object} options
 * @param {string} options.feature        what the call is for (used in reports)
 * @param {string} options.promptVersion  bump when the prompt changes
 * @param {Array}  options.messages
 * @param {{ interviewId?, userId? }} [options.context]  references only, never content
 * @returns {Promise<{ completion, logId }>}  throws the provider error (with .aiCallLogId) on failure
 */
export const callLLM = async ({
  feature,
  promptVersion = "",
  messages,
  model = DEFAULT_MODEL(),
  temperature,
  maxTokens,
  responseFormat,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  context = {},
}) => {
  const startedAt = Date.now();
  let attempts = 0;
  let completion = null;
  let lastError = null;

  while (attempts < maxAttempts) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      completion = await getClient().chat.completions.create(
        {
          messages,
          model,
          ...(temperature !== undefined && { temperature }),
          ...(maxTokens && { max_tokens: maxTokens }),
          ...(responseFormat && { response_format: responseFormat }),
        },
        { signal: controller.signal }
      );
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (!isRetryable(classifyError(err)) || attempts >= maxAttempts) break;
      await sleep(RETRY_BASE_DELAY_MS * attempts);
    } finally {
      clearTimeout(timer);
    }
  }

  const errorType = lastError ? classifyError(lastError) : "";
  const usage = completion?.usage || {};
  const logId = await writeLog({
    provider: "groq",
    model,
    feature,
    promptVersion,
    status: !lastError ? "success" : errorType === "timeout" ? "timeout" : "error",
    errorType,
    httpStatus: Number.isFinite(Number(lastError?.status)) ? Number(lastError.status) : null,
    errorMessage: lastError ? String(lastError.message || "").slice(0, ERROR_MESSAGE_MAX_CHARS) : "",
    attempts,
    latencyMs: Date.now() - startedAt,
    promptTokens: usage.prompt_tokens ?? null,
    completionTokens: usage.completion_tokens ?? null,
    totalTokens: usage.total_tokens ?? null,
    interviewId: context.interviewId || null,
    userId: context.userId || null,
  });

  if (lastError) {
    lastError.aiCallLogId = logId;
    throw lastError;
  }
  return { completion, logId };
};

/**
 * Add what the caller learned after the call (e.g. a fallback was used, or the
 * interview id once the interview exists). Never throws.
 */
export const annotateCall = async (logId, { outcome, interviewId } = {}) => {
  if (!logId) return;
  const update = {};
  if (outcome) update.outcome = outcome;
  if (interviewId) update.interviewId = interviewId;
  if (!Object.keys(update).length) return;
  try {
    await AiCallLog.updateOne({ _id: logId }, { $set: update });
  } catch (err) {
    console.warn("AI call log could not be updated:", err.message);
  }
};

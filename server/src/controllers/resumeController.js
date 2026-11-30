import PDFParser from 'pdf2json';
import crypto from "crypto";
import { annotateCall, callLLM } from "../services/llmClient.js";
import redisClient from "../config/redis.js";
import ResumeAnalysis from "../models/ResumeAnalysis.js";
import { logAction } from "../utils/auditLogger.js";
import { CREDIT_COSTS, spendCredits } from "../services/credits.js";

const NOT_ENOUGH_ATS_CREDITS_MESSAGE = `Not enough credits. An ATS scan requires ${CREDIT_COSTS.atsScan} credit.`;

const getResumeHash = (text) => {
  return crypto.createHash("sha256").update(text).digest("hex");
};

const normalizeResumeText = (text) => {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
};

// Bump when the ATS prompt below changes (used in AI usage reports).
const ATS_PROMPT_VERSION = "ats-v1";

const safeDecode = (raw) => {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    try {
      return unescape(raw);
    } catch {
      return raw;
    }
  }
};

const parsePdfText = (pdfParser, buffer) => new Promise((resolve, reject) => {
  const cleanup = () => {
    pdfParser.removeListener('pdfParser_dataError', onError);
    pdfParser.removeListener('pdfParser_dataReady', onReady);
  };

  const onError = (errData) => {
    cleanup();
    reject(new Error(errData?.parserError || 'Unknown PDF parsing error.'));
  };

  const onReady = (pdfData) => {
    cleanup();

    let extractedText = '';
    if (!pdfData?.Pages || !Array.isArray(pdfData.Pages)) {
      return reject(new Error('PDF parser returned invalid document structure.'));
    }

    for (const page of pdfData.Pages) {
      if (!page?.Texts || !Array.isArray(page.Texts)) continue;
      for (const textObj of page.Texts) {
        if (!textObj?.R || !Array.isArray(textObj.R)) continue;
        for (const t of textObj.R) {
          extractedText += `${safeDecode(t?.T)} `;
        }
      }
      extractedText += '\n';
    }

    resolve(extractedText.trim());
  };

  pdfParser.on('pdfParser_dataError', onError);
  pdfParser.on('pdfParser_dataReady', onReady);
  pdfParser.parseBuffer(buffer);
});

const parseAtsOutput = (rawContent) => {
  if (typeof rawContent !== 'string') {
    throw new Error('Groq completion response is not a string.');
  }

  let normalized = rawContent.trim();
  if (normalized.includes('```')) {
    normalized = normalized.replace(/```json/gi, '').replace(/```/g, '').trim();
  }

  const maybeJson = normalized.match(/\{[\s\S]*\}$/);
  if (maybeJson) {
    normalized = maybeJson[0];
  }

  return JSON.parse(normalized);
};

export const analyzeAtsResumeScore = async (req, res) => {
  const originalWarn = console.warn;

  try {
    // 🌟 SILENCE ENGINE CLUTTER: Intercept and drop pdf2json link/form element warnings
    console.warn = function (...args) {
      const logMessage = args.join(' ');
      if (logMessage.includes('NOT valid form element') || logMessage.includes('Unsupported: field.type')) {
        return; // Quietly drop the warning layout lines without printing
      }
      originalWarn.apply(console, args);
    };

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ message: 'Missing parameters. Please provide a valid resume PDF file.' });
    }


    // Parse PDF robustly. If parsing fails due to malformed or unsupported PDF
    // structure, return a clear 400 error to the client so the UI can show
    // a helpful message instead of a generic 500.
    let resumeRawText;
    try {
      resumeRawText = await parsePdfText(new PDFParser(), req.file.buffer);
    } catch (parseErr) {
      console.error('PDF parsing failed:', parseErr?.message || parseErr);

      // Attempt a tolerant fallback: try to heuristically extract text from
      // the raw PDF buffer by matching parentheses-delimited text tokens.
      try {
        const rawBuf = req.file.buffer.toString('latin1');
        const matches = [...rawBuf.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
        const heuristic = matches.join(' ').replace(/\s+/g, ' ').trim();

        if (heuristic && heuristic.length > 20) {
          resumeRawText = heuristic;
          console.warn('PDF parse fallback used - heuristic extraction length:', resumeRawText.length);
        } else {
          return res.status(400).json({
            message:
              'Uploaded PDF is malformed or unreadable. Please upload a different PDF (text-based, not a scanned image).',
          });
        }
      } catch (fallbackErr) {
        console.error('PDF fallback extraction failed:', fallbackErr?.message || fallbackErr);
        return res.status(400).json({
          message:
            'Uploaded PDF is malformed or unreadable. Please upload a different PDF (text-based, not a scanned image).',
        });
      }
    }

    if (!resumeRawText || !resumeRawText.trim()) {
      return res.status(400).json({ message: 'Unable to read file contents. The uploaded PDF may be empty or image-only.' });
    }

   const normalizedResumeText = normalizeResumeText(resumeRawText);
const resumeHash = getResumeHash(normalizedResumeText);
const cacheKey = `ats:${req.user._id}:${resumeHash}`;

let cached = null;

try {
  if (redisClient?.isReady) {
    cached = await redisClient.get(cacheKey);
  }
} catch (err) {
  console.warn("Redis cache read skipped:", err.message);
}

if (cached) {
  const cachedData = JSON.parse(cached);

  const historyRecord = await ResumeAnalysis.create({
  user: req.user._id,
  resumeName: req.file.originalname || "resume.pdf",
  resumeHash,
  type: "ats",
  score: cachedData.atsAnalysis?.score || 0,
  summary: cachedData.atsAnalysis?.summary || "",
  improvements: cachedData.atsAnalysis?.improvements || [],
  extractedText: cachedData.extractedText || "",
  cached: true,
});

await logAction({
  req,
  action: "ATS_CACHE_HIT",
  entityType: "ResumeAnalysis",
  entityId: historyRecord._id,
  metadata: {
    resumeName: req.file.originalname || "resume.pdf",
    score: cachedData.atsAnalysis?.score || 0,
  },
});

return res.status(200).json({
    status: "success",
    atsAnalysis: cachedData.atsAnalysis,
    extractedText: cachedData.extractedText,
    remainingCredits: req.user.credits,
    cached: true,
  });
}

// Quick pre-check only (cached results are free). The race-safe charge happens after analysis.
if (req.user.credits < CREDIT_COSTS.atsScan) {
  return res.status(402).json({ message: NOT_ENOUGH_ATS_CREDITS_MESSAGE });
}

    const prompt = `You are an elite, enterprise-grade Technical Recruiter and Automated ATS Resume Optimizer.
Analyze the following extracted text from a candidate's resume:

---
${resumeRawText}
---

CRITICAL RULES:
1. Calculate an overall objective ATS Match Score integer out of 100 based on standard industry keyword metrics, project tech stack depth, and quantitative achievement markers.
2. Compile a structured array called "improvements" containing concise, highly specific, actionable bullet points showing the candidate exactly how to upgrade their resume experience entries or project blocks.
3. Respond ONLY with a valid, completely flat JSON object matching the target schema below. Do not wrap in markdown backticks or text formatting wrappers.

Target Schema:
{
  "score": 75,
  "summary": "Brief high-level overview string highlighting overall strength and key domain omissions.",
  "improvements": [
    "Quantify your MERN stack project by detailing exactly how much latency decreased after implementing Redis cache layers.",
    "Add explicit containerization keywords such as Docker or deployment workflows to showcase scalable backend engineering know-how."
  ]
}`;

    let chatCompletion;
    let aiLogId;
    try {
      ({ completion: chatCompletion, logId: aiLogId } = await callLLM({
        feature: "ats",
        promptVersion: ATS_PROMPT_VERSION,
        messages: [{ role: 'system', content: prompt }],
        responseFormat: { type: 'json_object' },
        context: { userId: req.user._id },
      }));
    } catch (llmErr) {
      console.error('ATS analysis AI call failed:', llmErr.message);
      return res.status(502).json({
        message: "The AI service is temporarily unavailable. You have not been charged. Please try again.",
      });
    }

    const rawContent = String(chatCompletion?.choices?.[0]?.message?.content || '').trim();
    let aiOutput;

    try {
      aiOutput = parseAtsOutput(rawContent);
    } catch (parseError) {
      // Never show an invented score; the user is not charged.
      console.error('ATS analysis returned invalid JSON:', parseError.message);
      annotateCall(aiLogId, { outcome: "invalid_output" });
      return res.status(502).json({
        message: "We couldn't analyse this resume right now. You have not been charged. Please try again.",
      });
    }

// Charge 1 credit atomically, only after a real analysis exists.
const remainingCredits = await spendCredits(req.user._id, CREDIT_COSTS.atsScan);
if (remainingCredits === null) {
  return res.status(402).json({ message: NOT_ENOUGH_ATS_CREDITS_MESSAGE });
}

try {
  if (redisClient?.isReady) {
    await redisClient.setEx(
      cacheKey,
      60 * 60 * 24,
      JSON.stringify({
        atsAnalysis: aiOutput,
        extractedText: resumeRawText,
      })
    );
  }
} catch (err) {
  console.warn("Redis cache save skipped:", err.message);
}

const historyRecord = await ResumeAnalysis.create({
  user: req.user._id,
  resumeName: req.file.originalname || "resume.pdf",
  resumeHash,
  type: "ats",
  score: aiOutput?.score || 0,
  summary: aiOutput?.summary || "",
  improvements: aiOutput?.improvements || [],
  extractedText: resumeRawText,
  cached: false,
});

await logAction({
  req,
  action: "ATS_ANALYSIS_COMPLETED",
  entityType: "ResumeAnalysis",
  entityId: historyRecord._id,
  metadata: {
    resumeName: req.file.originalname || "resume.pdf",
    score: aiOutput?.score || 0,
    creditsUsed: 1,
  },
});

res.status(200).json({
  status: 'success',
  atsAnalysis: aiOutput,
  extractedText: resumeRawText,
  remainingCredits,
  cached: false
});
  } catch (err) {
    res.status(500).json({ message: err?.message || "Unexpected server error." });
  } finally {
    console.warn = originalWarn;
  }
};

export const getAtsHistory = async (req, res) => {
  try {
    const history = await ResumeAnalysis.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    res.status(200).json({
      status: "success",
      history,
    });
  } catch (err) {
    res.status(500).json({
      message: err?.message || "Failed to load ATS history.",
    });
  }
};
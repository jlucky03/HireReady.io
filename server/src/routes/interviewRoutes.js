import { Router } from "express";
import {
  startVoiceSession,
  submitAnswer,
  getInterviewHistory,
  getInterviewById,
  getInterviewAnalytics,
  retryInterviewEvaluation,
  abandonInterview,
} from "../controllers/interviewController.js";
import { protect } from "../middleware/authMiddleware.js";
import { redisRateLimiter } from "../middleware/rateLimiter.js";
import { validate } from "../middleware/validate.js";
import {
  startInterviewSchema,
  submitAnswerSchema,
} from "../validators/interviewValidator.js";

const router = Router();

// ── Voice Interview Loop Routes ──

// POST /api/interviews/start — Initialise session, return Q1
router.post(
  "/start",
  protect,
  redisRateLimiter({
    keyPrefix: "interview",
    limit: 10,
    windowSeconds: 60 * 60,
    message: "Interview start limit reached. Try again later.",
  }),
  validate(startInterviewSchema),
  startVoiceSession
);

// POST /api/interviews/submit — Submit answer, receive next Q or evaluation trigger
router.post("/submit", protect, validate(submitAnswerSchema), submitAnswer);

// ── Analytics & History ──
router.get("/analytics", protect, getInterviewAnalytics);
router.get("/history", protect, getInterviewHistory);
router.post("/:id/retry-evaluation", protect, retryInterviewEvaluation);
router.get("/:id", protect, getInterviewById);
router.patch("/:id/abandon", protect, abandonInterview);

export default router;
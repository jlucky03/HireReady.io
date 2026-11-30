import express from "express";

// Controller imports (business logic)
import { firebaseLogin, getMe } from "../controllers/authController.js";

// Middleware imports (auth guard)
import { protect } from "../middleware/authMiddleware.js";
import { redisRateLimiter } from "../middleware/rateLimiter.js";

const router = express.Router();

// POST /api/auth/firebase-login — Exchange Firebase ID token, upsert MongoDB user
// Limited per IP address (there is no logged-in user yet).
router.post(
  "/firebase-login",
  redisRateLimiter({
    keyPrefix: "login",
    limit: 30,
    windowSeconds: 15 * 60,
    message: "Too many sign-in attempts. Please wait a few minutes and try again.",
  }),
  firebaseLogin
);

// GET /api/auth/me — Return authenticated user profile (requires valid Bearer token)
router.get("/me", protect, getMe);

export default router;
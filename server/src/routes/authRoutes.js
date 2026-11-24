import express from "express";

// Controller imports (business logic)
import { firebaseLogin, getMe } from "../controllers/authController.js";

// Middleware imports (auth guard)
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

// POST /api/auth/firebase-login — Exchange Firebase ID token, upsert MongoDB user
router.post("/firebase-login", firebaseLogin);

// GET /api/auth/me — Return authenticated user profile (requires valid Bearer token)
router.get("/me", protect, getMe);

export default router;
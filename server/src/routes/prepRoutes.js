import { Router } from "express";
import {
  clearSkillOverride,
  getLearningLoop,
  getPrepProfile,
  getRecommendations,
  getSkillEvidence,
  rebuildPrepMemory,
  setSkillOverride,
  updatePrepGoals,
} from "../controllers/prepController.js";
import { protect } from "../middleware/authMiddleware.js";
import { redisRateLimiter } from "../middleware/rateLimiter.js";
import { validate } from "../middleware/validate.js";
import { setOverrideSchema, skillParamSchema, updateGoalsSchema } from "../validators/prepValidator.js";

// Preparation memory. All routes are scoped to the signed-in user (no user ids in URLs).
const router = Router();

router.get("/profile", protect, getPrepProfile);
router.get("/recommendations", protect, getRecommendations);
router.get("/learning-loop", protect, getLearningLoop);
router.put("/profile/goals", protect, validate(updateGoalsSchema), updatePrepGoals);
router.get("/skills/:skill/evidence", protect, validate(skillParamSchema), getSkillEvidence);
router.put("/skills/:skill/override", protect, validate(setOverrideSchema), setSkillOverride);
router.delete("/skills/:skill/override", protect, validate(skillParamSchema), clearSkillOverride);
router.post(
  "/rebuild",
  protect,
  redisRateLimiter({
    keyPrefix: "prep-rebuild",
    limit: 10,
    windowSeconds: 60 * 60,
    message: "Too many memory rebuilds. Please try again later.",
  }),
  rebuildPrepMemory
);

export default router;

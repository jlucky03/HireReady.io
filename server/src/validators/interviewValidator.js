import { z } from "zod";
import { REQUESTABLE_MODES } from "../services/interviewModes.js";
import { SKILL_KEYS } from "../services/skillTaxonomy.js";

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const startInterviewSchema = z.object({
  body: z.object({
  topic: z
  .string()
  .trim()
  .min(2, "Topic is required")
  .refine(
    (value) =>
      value.startsWith("RESUME_DATA_STREAM:") || value.length <= 100,
    {
      message: "Topic is too long",
    }
  ),

    difficulty: z.enum(["easy", "medium", "hard"]),
    company: z.string().trim().max(100).optional(),
    useTrends: z.boolean().optional(),
    // "resume" is accepted for older clients; the resume payload decides that mode.
    mode: z.enum([...REQUESTABLE_MODES, "resume"]).optional(),
    skill: z
      .string()
      .refine((key) => SKILL_KEYS.includes(key) && key !== "other", { message: "Unknown skill" })
      .optional(),
  })
  .refine((body) => body.mode !== "skill_practice" || Boolean(body.skill), {
    message: "Skill practice needs a skill",
    path: ["skill"],
  }),
});

export const submitAnswerSchema = z.object({
  body: z.object({
    interviewId: z
      .string()
      .regex(objectIdRegex, "Invalid interview ID"),

    answer: z
      .string()
      .trim()
      .min(1, "Answer is required")
      .max(5000, "Answer is too long"),

    // Index of the question being answered. Optional so older clients keep working;
    // when sent, the server rejects answers for a question that is no longer current.
    questionIndex: z.number().int().min(0).max(100).optional(),
  }),
});
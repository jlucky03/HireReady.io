import { z } from "zod";
import { EXPERIENCE_LEVELS, OVERRIDE_STATUSES } from "../models/PrepProfile.js";
import { SKILL_KEYS } from "../services/skillTaxonomy.js";

const skillKey = z
  .string()
  .refine((key) => SKILL_KEYS.includes(key) && key !== "other", { message: "Unknown skill" });

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "interviewDate must be YYYY-MM-DD")
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: "Invalid interviewDate" });

export const updateGoalsSchema = z.object({
  body: z
    .object({
      targetRole: z.string().trim().max(100).optional(),
      targetCompanies: z.array(z.string().trim().min(1).max(60)).max(5).optional(),
      interviewDate: isoDate.nullable().optional(),
      experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
      focusSkills: z.array(skillKey).max(10).optional(),
    })
    .strict(),
});

export const skillParamSchema = z.object({
  params: z.object({ skill: skillKey }),
});

export const setOverrideSchema = z.object({
  params: z.object({ skill: skillKey }),
  body: z
    .object({
      status: z.enum(OVERRIDE_STATUSES),
      note: z.string().trim().max(200).optional(),
    })
    .strict(),
});

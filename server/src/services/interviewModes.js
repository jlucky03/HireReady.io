// Interview modes: one registry so the validator, controller, prompt and client agree.
//
//   standard        5 questions on a topic the user picks
//   quick           3-question warm-up on a topic
//   skill_practice  5 questions on ONE skill from the taxonomy; uses that skill's memory
//                   (missed concepts) through the adaptive engine. Started from the practice plan.
//   resume          5 questions about the uploaded resume (selected by the resume payload)
//
// Every mode costs the same credits (CREDIT_COSTS.interview); per-mode pricing is a product decision.

import { SKILLS } from "./skillTaxonomy.js";

export const INTERVIEW_MODES = Object.freeze({
  standard: { key: "standard", label: "Standard", totalQuestions: 5, usesMemory: "topic" },
  quick: { key: "quick", label: "Quick warm-up", totalQuestions: 3, usesMemory: "topic" },
  skill_practice: { key: "skill_practice", label: "Skill practice", totalQuestions: 5, usesMemory: "skill" },
  resume: { key: "resume", label: "Resume deep-dive", totalQuestions: 5, usesMemory: "none" },
});

export const MODE_KEYS = Object.keys(INTERVIEW_MODES);
// Modes a client may request explicitly ("resume" is chosen by sending resume text).
export const REQUESTABLE_MODES = ["standard", "quick", "skill_practice"];

export const getMode = (key) => INTERVIEW_MODES[key] || INTERVIEW_MODES.standard;

const skillByKey = (key) => SKILLS.find((s) => s.key === key && s.key !== "other");

/**
 * Resolves what will actually be created from the (validated) request.
 * @returns {{ mode: string, topic: string, skill: string, totalQuestions: number }}
 */
export const resolveInterviewMode = ({ mode, topic, skill, isResume }) => {
  if (isResume) return { mode: "resume", topic, skill: "", totalQuestions: INTERVIEW_MODES.resume.totalQuestions };

  if (mode === "skill_practice") {
    const found = skillByKey(skill);
    if (!found) throw new Error("A valid skill is required for skill practice.");
    // The topic is the skill's own name: the client cannot steer it elsewhere.
    return { mode, topic: found.name, skill: found.key, totalQuestions: INTERVIEW_MODES.skill_practice.totalQuestions };
  }

  const resolved = getMode(mode === "quick" ? "quick" : "standard");
  return { mode: resolved.key, topic, skill: "", totalQuestions: resolved.totalQuestions };
};

/** Extra interviewer instructions per mode (trusted text; labels are JSON-quoted). */
export const modePromptLines = (interview) => {
  if (interview.mode === "quick") {
    return [
      `Session type: a short warm-up of ${interview.totalQuestions || 3} questions. Cover the most important fundamentals of the topic first; do not spend more than one question on a single narrow detail.`,
    ];
  }
  if (interview.mode === "skill_practice") {
    return [
      "Session type: targeted practice on one skill chosen from the candidate's practice plan. Stay within this skill, cover its core concepts and how they are applied in real projects, and follow the adaptive focus when one is given.",
    ];
  }
  return [];
};

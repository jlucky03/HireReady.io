// Small, fixed list of skills. Evaluations must use these keys so skill evidence
// can be grouped reliably across interviews (free-text labels drift).
// Extend deliberately; never rename a key that already has data.

export const SKILLS = [
  { key: "javascript", name: "JavaScript", category: "programming" },
  { key: "react", name: "React", category: "frontend" },
  { key: "nodejs", name: "Node.js", category: "backend" },
  { key: "api_design", name: "API design", category: "backend" },
  { key: "sql", name: "SQL", category: "databases" },
  { key: "dbms", name: "DBMS concepts", category: "databases" },
  { key: "caching", name: "Caching (e.g. Redis)", category: "backend" },
  { key: "message_queues", name: "Message queues (e.g. RabbitMQ)", category: "backend" },
  { key: "operating_systems", name: "Operating systems", category: "cs_fundamentals" },
  { key: "computer_networks", name: "Computer networks", category: "cs_fundamentals" },
  { key: "oop", name: "Object-oriented programming", category: "cs_fundamentals" },
  { key: "data_structures", name: "Data structures", category: "cs_fundamentals" },
  { key: "algorithms", name: "Algorithms", category: "cs_fundamentals" },
  { key: "system_design", name: "System design", category: "architecture" },
  { key: "project_architecture", name: "Project architecture", category: "architecture" },
  { key: "docker_devops", name: "Docker & DevOps", category: "infrastructure" },
  { key: "cloud", name: "Cloud", category: "infrastructure" },
  { key: "ai_ml", name: "AI/ML fundamentals", category: "ai_ml" },
  { key: "communication", name: "Communication", category: "soft_skills" },
  { key: "behavioral", name: "Behavioural / HR", category: "soft_skills" },
  { key: "other", name: "Other", category: "other" },
];

export const SKILL_KEYS = SKILLS.map((skill) => skill.key);

export const normalizeSkillKey = (value) => {
  const key = String(value || "").trim().toLowerCase();
  return SKILL_KEYS.includes(key) ? key : "other";
};

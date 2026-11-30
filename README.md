# HireReady AI

> **An AI voice interview coach that grades answers with evidence, remembers your weak skills, and measures whether practice actually helps.**

<p align="center">

![CI](https://github.com/jlucky03/HireReady.io/actions/workflows/ci.yml/badge.svg)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Node](https://img.shields.io/badge/Node.js-Express-green?logo=node.js)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-green?logo=mongodb)
![Groq](https://img.shields.io/badge/LLM-Groq-f55036)
![Redis](https://img.shields.io/badge/Redis-Cache-red?logo=redis)
![RabbitMQ](https://img.shields.io/badge/RabbitMQ-Queue-orange?logo=rabbitmq)
![Firebase](https://img.shields.io/badge/Firebase-Auth-yellow?logo=firebase)
![Docker](https://img.shields.io/badge/Docker-Compose-blue?logo=docker)
![AWS](https://img.shields.io/badge/AWS-EC2-orange?logo=amazonaws)

</p>

**Live:** https://hire-ready.duckdns.org/ (AWS EC2, Docker Compose, Nginx)

---

## Overview

Practising for technical interviews is hard to do alone: friends are not interviewers, coaching is expensive, and most AI tools reply with generic feedback such as "Good answer!" that you cannot verify.

HireReady runs a realistic **voice interview** with an AI interviewer that asks one question at a time and follows up on what you actually said. When the interview ends, every answer is graded against a **rubric**, and every judgement must be backed by an **exact quote from your answer**. The results build a **skill memory**, which drives personalised practice and a retest that shows whether you improved.

```text
Resume or topic → AI voice interview → evidence-based evaluation → skill memory
      → personalised plan → skill practice → retest → measured improvement
```

---

## Features

### AI voice interview
- Four modes: **Standard** (5 questions), **Quick** (3), **Skill practice** (5, targets one skill) and **Resume** (5, built from your resume)
- Questions are generated **one turn at a time**, using the full conversation so far
- Adaptive follow-ups: weak or vague answers get a related follow-up, strong answers move on, "I don't know" gets a simpler angle
- No repeated questions across your recent interviews (question history plus a near-duplicate check)
- Optional "recent trends" context from web search (Tavily) for the opening question
- Pause and resume an unfinished interview later

### Live voice conversation (browser Web Speech API)
- The question is read aloud, then the microphone opens automatically
- When you pause, a visible 2-second countdown sends your answer (cancel with **Keep talking**, or **Send now**)
- More thinking time for short answers (4 s pause under 15 words, otherwise 2.5 s); answers under 3 words are never auto-sent
- The microphone is off while the interviewer speaks, so its voice is never recorded
- **Talk now** button to interrupt the interviewer and answer straight away
- Live mode can be switched off for a fully manual flow (tap mic, review, submit)

### Evidence-based evaluation
- Each answer is scored 0–4 on five dimensions: **correctness, understanding, completeness, reasoning, practical application**
- The model must cite exact quotes from the answer; the server keeps only quotes that really appear in it
- **The server computes every score**, not the model; answers with no valid evidence are capped at 50/100
- Report shows rubric bars, quotes, missing concepts, an improvement tip and an ideal answer per question

### Skill memory and personalised practice
- 21-skill taxonomy; every evaluated answer becomes a piece of skill evidence
- Skill level = weighted average of evidence (weights by difficulty, verification and a 45-day recency half-life)
- Status (**strong / developing / weak**) only after at least 2 answers with enough confidence, so one answer never labels you
- Recommendations ranked by priority, each with a one-click **skill practice** interview
- **Learning loop:** baseline → practice → retest; a change of ±10 points counts as improved or declined

### ATS resume analyzer
- Upload a PDF; text is extracted with `pdf2json` (with a fallback for malformed PDFs)
- AI returns an ATS score (0–100), a summary and specific improvements as strict JSON
- Results are cached in Redis for 24 hours, keyed by a SHA-256 hash of the normalised resume text
- The credit is charged only after a valid result (invalid AI output never costs a credit)

### Credits, payments and admin
- New users get 5 credits; an interview costs 3, an ATS scan costs 1
- Credits are spent **atomically** (check and deduct in one MongoDB update), so parallel requests cannot double-spend
- Razorpay checkout with HMAC-SHA256 signature verification and idempotent credit top-ups
- Admin dashboard: users and credits, failed-evaluation retry, audit logs, service health (MongoDB, Redis, RabbitMQ)

---

## How the AI works

| Part | What it does | Key settings |
|---|---|---|
| **Interviewer** | Writes the next question from a system prompt plus the conversation history | Groq `openai/gpt-oss-120b`, temperature 0.6 |
| **Output cleaner** | Keeps exactly one question, removes praise ("Great answer!") and robotic announcements, max 2 sentences | Deterministic code |
| **Adaptive engine** | Classifies the last answer and decides: follow up, switch subject, or retest a weak concept; limits probing on one subject | Rule-based, unit-tested |
| **Evaluator** | One call grades the whole interview as JSON against the rubric, with evidence quotes | Temperature 0.2, JSON mode |
| **Scoring** | Validates the JSON, verifies quotes, computes scores, applies the no-evidence cap | Deterministic code |
| **ATS analysis** | Scores the resume and suggests improvements | JSON mode, Redis cache |

**Why this design:** the LLM does what it is good at (conversation and judgement in language), while scores, memory and recommendations are deterministic code that is explainable and testable. This limits the impact of hallucinations: a grade without real evidence from the answer cannot score high.

**Reliability and cost tracking:** all LLM traffic goes through one client (`llmClient.js`) with a 25-second timeout and one retry for transient errors (rate limit, server, network; timeouts are not retried). Every call is logged to `AiCallLog` with model, prompt version, latency, tokens and outcome (90-day retention). `npm run ai:report` summarises usage and failures.

**Not used:** embeddings, vector databases, RAG over documents and fine-tuning are not part of this project (see Future improvements).

---

## Architecture

```text
Browser (React 19 + Vite)
  │  Firebase Auth → ID token on every API call
  │  Web Speech API: speech-to-text and text-to-speech
  ▼
Nginx (port 80)
  ├── /        → frontend container (static React build)
  └── /api/*   → backend container (Express, port 5000)
                   ├── Firebase Admin: verify ID token → user in MongoDB
                   ├── MongoDB: users, interviews, resume scans, payments,
                   │            skill evidence, prep profiles, AI call logs, audit logs
                   ├── Redis: ATS cache, rate limiting
                   ├── Groq: interviewer turns, ATS analysis
                   ├── Tavily (optional): interview trend snippets
                   ├── Razorpay: orders and payment verification
                   └── RabbitMQ: ai-evaluation-queue (+ dead-letter queue)
                                   │
                                   ▼
                        Worker container: evaluate → Groq → scores → skill memory
```

If RabbitMQ is unavailable, the API evaluates directly through the same evaluator, so results never depend on which path ran. Evaluations stuck for too long are marked failed and can be retried by the user or an admin.

### Interview request flow

1. `POST /api/interviews/start`: check credits → resolve mode → load weak skills and question history → build prompt → Groq → clean output → save interview → charge credits atomically → return question 1
2. The question is spoken; the candidate answers by voice or text
3. `POST /api/interviews/submit`: save answer (index-checked; a stale or duplicate submit gets `409 out_of_sync`) → adaptive engine plans the next turn → Groq writes it → repeat check → return the next question
4. After the last answer: status `evaluating` → RabbitMQ job → worker grades all answers → server computes scores → skill memory updated
5. The report and the Skill Memory dashboard show the results

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Frontend | React 19, Vite, Tailwind CSS v4, Zustand | Component UI, fast builds, small global state store |
| Voice | Web Speech API (browser) | Speech recognition and synthesis without extra servers or cost |
| Backend | Node.js, Express, Zod | One language end to end; request validation |
| Database | MongoDB + Mongoose | Interviews with nested questions fit a document model |
| LLM | Groq (`openai/gpt-oss-120b`) | Low latency, which a live voice conversation needs |
| Queue | RabbitMQ (amqplib) | Slow evaluation runs in a background worker |
| Cache | Redis | ATS result cache and per-route rate limits |
| Auth | Firebase Auth + Firebase Admin | Managed login (email and Google); server-side token verification |
| Payments | Razorpay | Indian payment gateway with signature verification |
| Deployment | Docker Compose, Nginx, AWS EC2 | Seven containers behind one reverse proxy |
| CI | GitHub Actions | Tests, lint, build and Docker builds on every push |

---

## Security and reliability

- Firebase ID tokens verified on the server; Firebase credentials are mounted at runtime, never baked into images
- Admin role only from `ADMIN_EMAILS`, and only for verified email addresses
- Zod validation on request bodies and parameters; Redis rate limits on login sync, interview start/submit, ATS scans and memory rebuilds
- Atomic credit spending; Razorpay signatures compared in constant time; payments credited exactly once
- Interview session integrity: answers are tied to a question index, so double submits or a second tab cannot corrupt an interview
- Audit log for important actions; health endpoint for MongoDB, Redis and RabbitMQ
- RabbitMQ reconnects with exponential backoff; failed jobs go to a dead-letter queue

---

## Testing

| Suite | Count | Command |
|---|---|---|
| Server unit tests (`node:test`) | 106 | `cd server && npm test` |
| Integration tests (real server, local MongoDB, fake LLM) | 98 checks in 9 suites | `cd server && npm run test:integration` |
| Client unit tests | 25 | `cd client && npm test` |

The integration harness starts the real Express server against a separate test database and a fake Groq server, so tests never spend tokens. GitHub Actions runs all suites, ESLint, the production build and both Docker builds on every push to `main`. See [docs/TESTING.md](docs/TESTING.md).

---

## Project structure

```text
HireReady.io
├── client/                      React app
│   ├── src/
│   │   ├── InterviewRoom.jsx    voice interview room (live conversation)
│   │   ├── EvaluationReport.jsx rubric, evidence and ideal answers
│   │   ├── PrepDashboard.jsx    skill memory, recommendations, learning loop
│   │   ├── DashboardHome.jsx    start interviews, ATS analyzer
│   │   ├── hooks/               useVoiceInput, live conversation rules
│   │   ├── components/          design system (ui.jsx), cards, toasts
│   │   └── config/api.js        authenticated fetch
│   └── test/
├── server/                      Express API + worker
│   ├── src/
│   │   ├── controllers/         interview, resume, prep, payment, admin, auth
│   │   ├── services/            llmClient, interviewerPrompt, adaptiveEngine,
│   │   │                        evaluateInterview, evaluationScoring, skillMemory,
│   │   │                        recommendations, learningLoop, questionHistory
│   │   ├── models/              User, Interview, SkillEvidence, PrepProfile,
│   │   │                        ResumeAnalysis, Payment, AiCallLog, AuditLog
│   │   ├── workers/             RabbitMQ evaluation worker
│   │   └── middleware/          auth, admin, rate limiter, validation
│   ├── scripts/                 AI usage and learning-loop reports, makeAdmin
│   └── test/                    unit tests + integration harness
├── nginx/default.conf
├── docker-compose.devops.yml
└── .github/workflows/ci.yml
```

---

## API overview

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/firebase-login` (sync Firebase user), `GET /api/auth/me` |
| Interviews | `POST /start`, `POST /submit`, `GET /history`, `GET /analytics`, `GET /:id`, `GET /:id/state`, `PATCH /:id/abandon`, `POST /:id/retry-evaluation` |
| Prep (skill memory) | `GET /profile`, `PUT /profile/goals`, `GET /recommendations`, `GET /learning-loop`, `GET /skills/:skill/evidence`, `PUT` / `DELETE /skills/:skill/override`, `POST /rebuild` |
| Resume | `POST /api/resume/analyze` (ATS scan), `GET /api/resume/history` |
| Payments | `POST /create-order`, `POST /verify`, `GET /history` |
| Admin | `GET /overview`, `GET /users`, `PATCH /users/:id/credits`, `GET /failed-interviews`, `POST /failed-interviews/:id/retry`, `GET /health`, `GET /audit-logs` |
| Health | `GET /api/health` |

---

## Getting started

### Prerequisites
Node.js 20+, MongoDB, Redis, RabbitMQ (optional locally, evaluation falls back to direct mode), a Firebase project, a Groq API key, Razorpay test keys.

### Install

```bash
git clone https://github.com/jlucky03/HireReady.io.git
cd HireReady.io
cd server && npm install
cd ../client && npm install
```

### Environment variables

`server/.env`

```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/HireReady
REDIS_URL=redis://localhost:6379
RABBITMQ_URL=amqp://localhost:5672
CLIENT_URL=http://localhost:5173
CORS_ORIGINS=                      # extra allowed origins, comma separated
ADMIN_EMAILS=                      # comma separated
GROQ_API_KEY=
GROQ_MODEL=                        # optional, default openai/gpt-oss-120b
TAVILY_API_KEY=                    # optional, enables trend context
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
# Firebase Admin credentials, one of:
FIREBASE_SERVICE_ACCOUNT_JSON=     # the service-account JSON itself
FIREBASE_SERVICE_ACCOUNT_PATH=     # or a path to the JSON file
# (otherwise server/firebase-service-account.json is used; it is gitignored)
```

`client/.env`

```env
VITE_API_URL=http://localhost:5000   # leave empty in production behind Nginx
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
```

### Run locally

```bash
cd server && npm run dev        # API on :5000
cd server && npm run worker     # evaluation worker
cd client && npm run dev        # app on http://localhost:5173
```

Voice features need Chrome or Edge (Web Speech API).

---

## Deployment (Docker Compose on EC2)

Images are published to Docker Hub as `jlucky/hireready-backend` and `jlucky/hireready-frontend`. Secrets stay on the server: `server/.env` is passed with `env_file`, and the Firebase key is mounted read-only.

```bash
# Build and publish (from the repository root)
docker build -t jlucky/hireready-backend:latest ./server
docker build -t jlucky/hireready-frontend:latest ./client
docker push jlucky/hireready-backend:latest
docker push jlucky/hireready-frontend:latest

# On the server: update only the app containers, data services keep running
docker compose -f docker-compose.devops.yml pull backend worker frontend
docker compose -f docker-compose.devops.yml up -d --no-deps --force-recreate backend worker frontend
docker compose -f docker-compose.devops.yml restart nginx
docker compose -f docker-compose.devops.yml ps
```

---

## Screenshots

| | |
|---|---|
| ![Authentication](screenshots/auth.png) | ![Dashboard](screenshots/dashboard.png) |
| ![ATS Analyzer](screenshots/ats-analyzer.png) | ![Interview Room](screenshots/interview-room.png) |
| ![Evaluation Report](screenshots/evaluation-report.png) | ![Progress Dashboard](screenshots/progress-dashboard.png) |
| ![Payment History](screenshots/payment-history.png) | ![Admin Dashboard](screenshots/admin-dashboard.png) |

---

## Limitations

- Voice depends on the browser's Web Speech API (best in Chrome and Edge); recognition quality varies with accent and noise
- Interruption is button-based (**Talk now**): browsers give no echo cancellation for their own speech output, so automatic voice barge-in would record the interviewer
- LLM grading can vary between runs; low temperature, a fixed rubric, quote verification and server-side scoring reduce but do not remove this
- Scanned (image-only) PDFs are rejected; there is no OCR

## Future improvements

- RAG over a curated question and concept bank (embeddings + vector search) to ground questions and ideal answers
- Calibrate AI grades against human-graded answers and track agreement over time
- Streaming LLM responses and server-side speech for lower latency and wider browser support
- Automatic deployment (CD), HTTPS and monitoring dashboards (Prometheus, Grafana)
- Coding interview mode

---

## Author

**Lucky Sanodiya**
Final-year B.Tech Information Technology, National Institute of Technology (NIT) Raipur

Interests: AI applications, backend engineering, distributed systems, cloud and DevOps

GitHub: https://github.com/jlucky03

---

## License

Developed for educational and portfolio purposes.
© 2026 Lucky Sanodiya. All rights reserved.

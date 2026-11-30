# Testing

HireReady is tested at three levels. Automated tests check the logic and the API. Screenshots check the UI. Experiments (Phase 19) measure quality with real users and the real AI model.

| Level | What it proves | Count |
|---|---|---|
| Unit tests (server) | Pure rules are correct: scoring, memory, recommendations, adaptive decisions, learning loop, prompt building, question history | 106 tests in 11 files |
| Unit tests (client) | Display, speech-input, interview-conversation and live-conversation helpers | 25 tests in 4 files |
| Integration tests | The real backend works end to end against a real MongoDB | 98 checks in 9 suites |
| Visual checks | Every main screen renders correctly at desktop and phone width | Screenshots (manual) |
| Experiments | Grading quality, recommendation effect, voice accuracy | Phase 19 |

## How to run

From the repository root:

```bash
npm test                  # all unit tests (server + client), no database needed
npm run test:integration  # integration suites; needs MongoDB on 127.0.0.1:27017
npm run test:all          # unit + integration + lint + production build
```

From `server/`:

```bash
npm run test:coverage                              # unit tests with a line/branch coverage table
npm run test:integration -- --json summary.json    # integration summary as JSON (for reports)
```

## Integration test environment

The integration harness (`server/test/integration/harness.mjs`) starts the **real** server (`src/server.js`) as a separate process. Its environment is controlled:

- **Database:** a separate local database, `hireready_integration_test`, wiped at the start of every suite. The harness refuses to run against any database whose name does not end in `_test`.
- **AI provider:** a fake Groq server on localhost that returns controllable replies. A test can make it valid, slow, failing, empty, invalid JSON, fabricated quotes, or missing answers. No API key is used and no cost is incurred.
- **Redis and RabbitMQ:** deliberately unreachable, so the fallback paths are always tested: the rate limiter bypasses Redis, and evaluation runs directly instead of through the queue.
- **Authentication:** no Firebase credentials. The server must *fail closed* (real tokens get 401, tested). The suites use the development token, which only works when `NODE_ENV=development` and `ALLOW_LOCAL_UNAUTH=true`.

CI (`.github/workflows/ci.yml`) runs exactly this setup, with MongoDB as a service container.

## Test inventory

### Server unit tests (`server/test/*.test.js`)

| File | Tests | Covers |
|---|---|---|
| `interviewLifecycle.test.js` | 9 | Interview states, legacy statuses, which question is current |
| `security.test.js` | 3 | Timing-safe comparison, regex escaping, admin e-mail parsing |
| `aiUsage.test.js` | 5 | Percentiles, pricing parser, cost and usage summaries |
| `evaluationScoring.test.js` | 10 | AI output validation, quote verification, rubric → score, evidence cap, "no answer" = 0 |
| `skillMemory.test.js` | 9 | Evidence weights, recency decay, confidence, status thresholds, trend |
| `recommendations.test.js` | 9 | Ranking formula, reasons, user corrections, untested focus skills, interview-date urgency |
| `adaptiveEngine.test.js` | 9 | No steering by answer length; "I don't know" handling; memory concepts offered, recorded only when used |
| `interviewModes.test.js` | 3 | Mode resolution, start-request validation, mode prompt lines |
| `learningLoop.test.js` | 6 | Baseline, retest, change thresholds, plan/non-plan summaries, retest reminders |
| `interviewerPrompt.test.js` | 12 | Conversational lead-ins kept, praise removed, one question, two-sentence limit, fallbacks, untrusted text kept out of system instructions |

### Client unit tests (`client/test/*.test.js`)

| File | Tests | Covers |
|---|---|---|
| `speechUtils.test.js` | 9 | Speech-recognition transcript merging and language choice |
| `prepDisplay.test.js` | 6 | Goal form conversion and limits, labels, number formatting |
| `interviewConversation.test.js` | 3 | Interview conversation history, retried submits, report "Why this question" reasons |

### Integration suites (`server/test/integration/*.mjs`)

| Suite | Checks | Covers |
|---|---|---|
| `sessionIntegrity` | 17 | Start, submit, pause/resume, double-submit safety, out-of-sync tabs, evaluation states |
| `securityCredits` | 16 | Auth bypass rules, fail-closed auth, admin access, payment signature and idempotency, atomic credits |
| `aiInstrumentation` | 9 | One log row per AI call, retries, real timeout, outcome tagging, no private text in logs, usage report |
| `evaluationEngine` | 9 | Per-question evaluation, injection-safe prompt, invented quotes dropped, retry on bad output, legacy reports |
| `prepMemory` | 10 | Evidence rows, "one bad answer is not weak", goals, corrections, rebuild, user isolation, memory failure never breaks grading |
| `recommendations` | 5 | Plan order and reasons, goals, "not relevant", user isolation |
| `adaptiveEngine` | 10 | No length-based steering, "I don't know" handling, memory concepts recorded only when used, praise removed end to end, no duplicate decisions |
| `interviewModes` | 6 | Standard, quick (3 questions end to end), skill practice, resume precedence, invalid requests not charged |
| `learningLoop` | 7 | Plan snapshot, baseline → practice → retest, retest reminders, cross-user report |

## Coverage (server unit tests)

Measured with Node's built-in coverage (`npm run test:coverage`). It covers the modules the unit tests load, and those modules hold the project's rules.

| Module | Lines | Branches |
|---|---|---|
| evaluationScoring.js | 100% | 96.7% |
| skillMemory.js | 100% | 83.1% |
| recommendations.js | 99.2% | 90.7% |
| adaptiveEngine.js | 96.7% | 85.5% |
| learningLoop.js | 100% | 95.5% |
| interviewerPrompt.js | 98.1% | 77.9% |
| interviewModes.js | 100% | 94.7% |
| interviewLifecycle.js | 100% | 100% |
| aiUsageStats.js | 100% | 94.9% |
| **All measured files** | **93.7%** | **90.0%** |

`llmClient.js` (36% here) and the controllers are exercised by the integration suites. Node's coverage tool does not measure code running in the separate server process, so those suites add no numbers to this table.

## Requirement → test traceability (examples)

| Requirement | Tested by |
|---|---|
| A score must be based on what the candidate actually said | `evaluationScoring.test.js` (quote verification), `evaluationEngine` ("invented quotes are dropped") |
| One bad answer must never label a skill weak | `skillMemory.test.js`, `prepMemory` |
| The AI must never follow instructions hidden in answers or resumes | `evaluationEngine` (answers only in user data), `interviewerPrompt.test.js`, `adaptiveEngine.test.js` |
| Credits can never be double-spent or charged for failed work | `securityCredits`, `interviewModes` (invalid requests not charged) |
| A double click must not submit an answer twice | `sessionIntegrity`, `adaptiveEngine` (no duplicate decision) |
| Users only ever see their own data | `prepMemory`, `recommendations`, `learningLoop` (planted data from another user) |
| An AI outage must not lose answers | `sessionIntegrity`, `evaluationEngine` (failed → retry) |
| Without credentials the server must refuse real tokens | `securityCredits` ("fails closed") |

## Bugs found by testing and review

Each was fixed before its phase was accepted.

- **Phase 1C (code review):** new users could not sign in, because the client no longer called the account-sync endpoint.
- **Phase 8 (integration test):** every interview start failed because a variable was used before it was defined. The modes suite caught it.
- **Phase 18 (unit test):** the interviewer's spoken question could start with "Question 1:" when the AI wrote filler before the label. This was caught while writing `interviewerPrompt.test.js`.

Some first-run failures were mistakes in the test's own expected numbers (for example, 15/20 is 75, not 60). Those were corrected in the test, not in the code.

## Not covered by automated tests

- **Real AI behaviour:** whether the real Groq model follows the prompts, and how good its grading is. This is measured in Phase 19 (experiment E2: AI vs human grading).
- **Browser end-to-end tests:** there are none. The UI was checked with real screenshots of every main screen at desktop and phone width, using mock data.
- **Speech recognition accuracy** in real browsers: experiment E5.
- **The real Razorpay checkout, the real Firebase sign-in, and the RabbitMQ worker with a real broker.** These are part of the manual checklist below.
- **Load and performance testing.**

## Manual checklist (before a demo or release)

1. Sign up, sign in, sign out, sign in with Google.
2. Run one full interview by voice (Chrome or Edge) and check the report: per-question scores, quotes, and "Why this question".
3. Open Skill memory. Check the plan reasons, the "Why?" evidence, a correction, and saving goals.
4. Start a practice from the plan, then check "Did practice help?".
5. Buy credits in Razorpay test mode and check Billing history.
6. Admin: search a user, change credits, retry a failed evaluation.
7. Run `npm run ai:report -- --days 1` and check that the evaluation's `invalid_output` rate is close to 0%.

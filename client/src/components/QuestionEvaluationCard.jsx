import { Badge, ScoreBar } from "./ui";
import { scoreTone } from "./uiStyles";

const QUALITY = {
  strong: { label: "Strong", tone: "good" },
  adequate: { label: "Good", tone: "good" },
  partial: { label: "Partial", tone: "warn" },
  vague: { label: "Vague", tone: "warn" },
  incorrect: { label: "Incorrect", tone: "bad" },
  no_answer: { label: "No answer", tone: "neutral" },
};

// Display names for the skill taxonomy keys (server: services/skillTaxonomy.js).
const SKILL_NAMES = {
  javascript: "JavaScript", react: "React", nodejs: "Node.js", api_design: "API design", sql: "SQL",
  dbms: "DBMS", caching: "Caching", message_queues: "Message queues", operating_systems: "Operating systems",
  computer_networks: "Networks", oop: "OOP", data_structures: "Data structures", algorithms: "Algorithms",
  system_design: "System design", project_architecture: "Architecture", docker_devops: "Docker & DevOps",
  cloud: "Cloud", ai_ml: "AI / ML", communication: "Communication", behavioral: "Behavioural",
};
const skillLabel = (key) => (key && key !== "other" ? SKILL_NAMES[key] || key.replace(/_/g, " ") : null);

const ConceptList = ({ title, items, marker }) =>
  items?.length ? (
    <div>
      <h4 className="text-[13px] font-medium text-ink">{title}</h4>
      <ul className="mt-1 space-y-1 text-[13px] text-ink-2">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2">
            <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${marker}`} aria-hidden />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  ) : null;

// One question of the report. Shows only stored evaluation data — never placeholder feedback.
export default function QuestionEvaluationCard({ question, index, decision }) {
  const evaluation = question.evaluation;
  const quality = QUALITY[evaluation?.quality];
  const skill = skillLabel(evaluation?.skill);

  return (
    <article className="rounded-xl border border-line bg-surface shadow-card print:break-inside-avoid print:border-gray-300 print:shadow-none">
      <header className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-3">
          <span className="tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand">{index + 1}</span>
          <h3 className="text-sm font-medium leading-relaxed text-ink">{question.question}</h3>
        </div>
        {evaluation && (
          <div className="flex shrink-0 items-center gap-2 pl-8 sm:pl-0">
            {skill && <Badge>{skill}</Badge>}
            {quality && <Badge tone={quality.tone}>{quality.label}</Badge>}
            <span className="tabular w-16 text-right font-display text-lg font-semibold text-ink">
              {evaluation.score}
              <span className="text-xs font-normal text-muted">/100</span>
            </span>
          </div>
        )}
      </header>

      <div className="space-y-4 px-5 py-4">
        {decision?.reason && (
          <p className="text-xs text-muted">
            <span className="font-medium text-ink-2">Why this question: </span>
            {decision.reason}
            {decision.usedFallback && " (The interviewer's reply was unusable, so a standard question was used.)"}
          </p>
        )}

        {evaluation && <ScoreBar value={evaluation.score} tone={scoreTone(evaluation.score)} />}

        <div>
          <h4 className="text-[13px] font-medium text-ink">Your answer</h4>
          <p className="mt-1 whitespace-pre-line rounded-md bg-subtle px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
            {question.answer || "No answer recorded."}
          </p>
        </div>

        {!evaluation ? (
          <p className="text-[13px] text-muted">Detailed feedback isn&apos;t available for this older interview.</p>
        ) : (
          <>
            {evaluation.evidenceQuotes?.length > 0 && (
              <div>
                <h4 className="text-[13px] font-medium text-ink">Evidence from your answer</h4>
                <ul className="mt-1 space-y-1">
                  {evaluation.evidenceQuotes.map((quote, i) => (
                    <li key={i} className="border-l-2 border-brand/40 pl-3 text-[13px] italic text-ink-2">
                      “{quote}”
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {evaluation.evidenceMissing && evaluation.quality !== "no_answer" && (
              <p className="rounded-md border border-warn/25 bg-warn-tint px-3 py-2 text-xs text-warn">
                No statement in your answer could be verified as evidence, so this score is capped at 50.
              </p>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <ConceptList title="Correct" items={evaluation.correctConcepts} marker="bg-good" />
              <ConceptList title="Incorrect" items={evaluation.incorrectConcepts} marker="bg-bad" />
              <ConceptList title="Missing" items={evaluation.missingConcepts} marker="bg-warn" />
            </div>

            {(evaluation.explanation || evaluation.improvement) && (
              <div className="space-y-1.5 text-[13px] leading-relaxed">
                {evaluation.explanation && <p className="text-ink-2">{evaluation.explanation}</p>}
                {evaluation.improvement && (
                  <p className="text-ink">
                    <span className="font-medium">How to improve: </span>
                    {evaluation.improvement}
                  </p>
                )}
              </div>
            )}

            {question.idealAnswer && (
              <details className="group rounded-md border border-line">
                <summary className="cursor-pointer list-none px-3 py-2 text-[13px] font-medium text-brand hover:bg-subtle">
                  <span className="group-open:hidden">Show a model answer</span>
                  <span className="hidden group-open:inline">Hide the model answer</span>
                </summary>
                <p className="border-t border-line px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">{question.idealAnswer}</p>
              </details>
            )}
          </>
        )}
      </div>
    </article>
  );
}

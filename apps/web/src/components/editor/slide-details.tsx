import { correctIndexesOf, slideDisplayTitle, t } from "@slide-solution/shared";
import { optionColor } from "@/components/slides/option-colors";
import type { DeckSlide } from "./editor-types";

// Read-only summary of the selected slide, shown above the editing form.
// Rows are borderless muted chips (rounded-sm, surface-muted): the panel
// already provides the surface and the section separator, so nested
// borders would only add clutter.
export function SlideDetails({ slide }: { slide: DeckSlide }) {
  const d = slide.data;
  return (
    <div className="mb-4 flex flex-col gap-3 border-b border-line pb-4">
      <h3 className="text-xl font-bold text-ink">{slideDisplayTitle(d)}</h3>
      {"question" in d && d.question !== slideDisplayTitle(d) && (
        <p className="text-ink">{d.question}</p>
      )}
      {"prompt" in d && d.prompt !== slideDisplayTitle(d) && (
        <p className="text-ink">{d.prompt}</p>
      )}
      {"body" in d && d.body && (
        <p className="whitespace-pre-wrap text-ink">{d.body}</p>
      )}
      {"statements" in d && (
        <div>
          <p className="text-sm text-ink-muted">{t("editor.statements")}</p>
          <ol className="mt-2 flex flex-col gap-2">
            {d.statements.map((statement, i) => (
              <li key={i} className="rounded-sm bg-surface-muted px-2 py-1">
                {i + 1}. {statement}
              </li>
            ))}
          </ol>
        </div>
      )}
      {"pairs" in d && (
        <div>
          <p className="text-sm text-ink-muted">{t("editor.pairs")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {d.pairs.map((pair, i) => (
              <li key={i} className="rounded-sm bg-surface-muted px-2 py-1">
                <span className="font-semibold">{pair.prompt}</span>
                <span className="mx-1 text-ink-muted">→</span>
                <span>{pair.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {"acceptedAnswers" in d && (
        <div>
          <p className="text-sm text-ink-muted">{t("editor.accepted_answers")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {d.acceptedAnswers.map((answer, i) => (
              <li key={i} className="rounded-sm bg-surface-muted px-2 py-1">
                {answer}
              </li>
            ))}
          </ul>
        </div>
      )}
      {"options" in d && (
        <div>
          <p className="text-sm text-ink-muted">{t("editor.options")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {d.options.map((option, i) => {
              const isCorrect = d.type === "pickanswer" && correctIndexesOf(d).includes(i);
              return (
                <li
                  key={i}
                  className={`rounded-sm border px-2 py-1 ${optionColor(i).box}`}
                >
                  {option}
                  {isCorrect && " ✓"}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

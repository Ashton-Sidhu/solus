import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { formatAnswer, previewMarkdown } from "@solus/contracts/question-answer";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";

export function pendingInputQuestions(question: Pick<PendingQuestion, "questions">) {
  return question.questions.map((item) => ({
    id: item.id ?? item.question,
    header: item.header ?? item.question,
    question: item.question,
    multiSelect: item.multiSelect,
    options: item.options.map((option) => ({
      ...option,
      description: option.description ?? "",
      ...(option.preview ? { preview: previewMarkdown(option.preview) } : {}),
    })),
  }));
}

function chosenAndTyped(chosen: readonly string[], typed: string): PendingUserInputDraftAnswer {
  if (chosen.length === 0) return { customAnswer: typed };
  return { customAnswer: typed, selectedOptionValues: chosen };
}

export function toggleQuestionOption(
  question: { readonly multiSelect?: boolean | undefined },
  draft: PendingUserInputDraftAnswer | undefined,
  value: string,
): PendingUserInputDraftAnswer {
  const chosen = draft?.selectedOptionValues ?? [];
  const next = chosen.includes(value)
    ? chosen.filter((entry) => entry !== value)
    : question.multiSelect
      ? [...chosen, value]
      : [value];
  return chosenAndTyped(next, draft?.customAnswer ?? "");
}

export function typeQuestionRemark(
  draft: PendingUserInputDraftAnswer | undefined,
  text: string,
): PendingUserInputDraftAnswer {
  return chosenAndTyped(draft?.selectedOptionValues ?? [], text);
}

export function isQuestionOptionSelected(
  draft: PendingUserInputDraftAnswer | undefined,
  value: string,
): boolean {
  return draft?.selectedOptionValues?.includes(value) ?? false;
}

export function pendingInputAnswers(
  questions: readonly { readonly id: string }[],
  drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>,
  attachmentPaths?: Readonly<Record<string, readonly string[]>>,
): Record<string, string> {
  return Object.fromEntries(
    questions.map((question) => [
      question.id,
      formatAnswer(
        drafts[question.id]?.selectedOptionValues?.join(", ") ?? "",
        drafts[question.id]?.customAnswer,
        attachmentPaths?.[question.id],
      ),
    ]),
  );
}

import { useState } from "react";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { TurnEndRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { isSecretTool, secretReceiptRows } from "@solus/contracts/secret-request";
import { continueHostOutcome } from "@solus/contracts/session-continuation";
import { questionKey } from "@solus/contracts/question-answer";
import { parseQuestionInput } from "@solus/contracts/question-history";
import { AppText } from "../../../components/ui/AppText";
import { Pressable, View, type ColorValue } from "react-native";
import { useFeedRowScope } from "./feed-row-scope";
import { MessageActivityRow } from "./message-activity-row";
import { SymbolView } from "../../../components/ui/AppSymbol";

export function ThoughtRow({ id, color }: { id: string; color: ColorValue }) {
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, id);
  if (item?.kind !== "thought") return null;
  return (
    <MessageActivityRow
      expansion={scope.feed.expansion}
      expansionKey={`tool-detail:${id}`}
      icon={{ ios: "brain", android: "psychology" }}
      iconColor={color}
      label={item.text.split("\n", 1)[0]?.replace(/^[#* ]+|\*+$/g, "") || "Thought"}
      detail={item.text}
      timestamp={item.timestamp}
      isFailed={false}
    />
  );
}

export function AnswerCard({ item }: { item: Extract<TranscriptItem, { kind: "answer" | "tool" }> }) {
  if (item.kind === "tool" && isSecretTool(item.toolName)) {
    return (
      <View accessibilityLabel="Secret request" className="gap-1 py-2">
        {secretReceiptRows(item.secretOutcomes ?? [], item.input ?? undefined).map((row, index) => (
          <AppText key={index} className="text-sm text-foreground-muted">
            {row.outcome === "saved" ? "✓" : "−"} {row.name} · {row.label}
          </AppText>
        ))}
      </View>
    );
  }
  const input = item.kind === "answer" ? item.answer : item.questionAnswer;
  const outcome = input?.answers && continueHostOutcome(input.answers);
  if (outcome)
    return (
      <AppText className="py-2 text-sm text-foreground-muted">
        {outcome.kind === "chosen" ? `✓ Continued on ${outcome.label}` : "− Stayed here"}
      </AppText>
    );
  return <QuestionReceipt item={item} />;
}

function QuestionReceipt({ item }: { item: Extract<TranscriptItem, { kind: "answer" | "tool" }> }) {
  const { feed } = useFeedRowScope();
  const key = `answer:${item.id}`;
  const expanded = useFeedOpen(feed.expansion, key);
  const input =
    item.kind === "answer"
      ? item.answer
      : (item.questionAnswer ?? parseQuestionInput(item.input ?? undefined));
  const fallback =
    item.kind === "tool" && (item.questionResult || (item.status === "error" && "Did not complete"));
  const questions = input?.questions ?? [];
  const title =
    questions.length === 1
      ? questions[0]!.question
      : questions.length
        ? `${questions.length} questions`
        : "Agent question";
  const answers = questions.map((question) => {
    const value = input?.answers?.[questionKey(question)];
    return value === undefined ? fallback || "No answer recorded" : value.trim() || "Left to the agent";
  });
  return (
    <View className="my-1 rounded-xl border border-border bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => feed.expansion.toggle(key)}
        className="min-h-11 flex-row items-center gap-3 p-3"
      >
        <View className="min-w-0 flex-1 gap-1">
          <AppText
            className="font-t3-medium text-sm text-foreground"
            numberOfLines={expanded ? undefined : 2}
          >
            {title}
          </AppText>
          {!expanded || !questions.length ? (
            <AppText className="text-sm text-foreground-muted" numberOfLines={expanded ? undefined : 2}>
              {answers.join(" · ") || fallback || "No answer recorded"}
            </AppText>
          ) : null}
        </View>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {expanded &&
        questions.map((question, index) => (
          <View key={index} className="gap-1 border-t border-border-subtle p-3">
            {questions.length > 1 && <AppText selectable>{question.question}</AppText>}
            <AppText selectable className="font-t3-medium text-sm">
              {answers[index]}
            </AppText>
            {question.options.map((option, i) => (
              <AppText key={i} selectable className="text-xs text-foreground-muted">
                {option.label}
                {option.description ? ` · ${option.description}` : ""}
              </AppText>
            ))}
          </View>
        ))}
    </View>
  );
}

export function TurnEndCard({ row, color }: { row: TurnEndRow; color: ColorValue }) {
  const { feed, store } = useFeedRowScope();
  const [pending, setPending] = useState(false);
  const promptId = row.retryPromptId;
  return (
    <View>
      <MessageActivityRow
        expansion={feed.expansion}
        expansionKey={row.key}
        icon={row.failed ? "xmark" : "minus"}
        iconColor={color}
        label={row.label}
        detail={row.detail || null}
        timestamp={undefined}
        isFailed={false}
      />
      {promptId && store?.controller.mayDrive && store.controller.showsHostConversation && (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center px-2"
          disabled={pending}
          onPress={() => {
            setPending(true);
            void store.controller.retryTurn(promptId).finally(() => setPending(false));
          }}
        >
          <AppText className="font-t3-medium text-sm">{pending ? "Retrying…" : "Retry"}</AppText>
        </Pressable>
      )}
    </View>
  );
}

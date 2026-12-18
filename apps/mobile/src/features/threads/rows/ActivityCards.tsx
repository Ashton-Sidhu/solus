import { useState } from "react";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { TurnEndRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { isSecretTool } from "@solus/contracts/secret-request";
import { continueHostOutcome } from "@solus/contracts/session-continuation";
import { answeredQuestions } from "@solus/client-core/answered-question";
import { toolRowLabel } from "@solus-mobile/features/threads/thread-work-log-presentation";
import { ContinueHostAnswer } from "../ContinueHostRequestCard";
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
    return <AppText className="py-2 text-sm text-foreground-muted">{toolRowLabel(item)}</AppText>;
  }
  const answer = item.kind === "answer" ? item.answer : item.questionAnswer;
  const outcome = answer && continueHostOutcome(answer.answers);
  if (outcome) return <ContinueHostAnswer answered={outcome} />;
  return <QuestionReceipt item={item} />;
}

function QuestionReceipt({ item }: { item: Extract<TranscriptItem, { kind: "answer" | "tool" }> }) {
  const { feed } = useFeedRowScope();
  const key = `answer:${item.id}`;
  const expanded = useFeedOpen(feed.expansion, key);
  const { questions, summary } = item.kind === "answer"
    ? answeredQuestions(item.answer, undefined)
    : answeredQuestions(item.questionAnswer, item.input ?? undefined);
  const fallback = item.kind === "tool" && (item.questionResult || (item.status === "error" && "Did not complete"));
  const target = summary.target || fallback || "No answer recorded";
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
            {summary.label}
          </AppText>
          {!expanded || !questions.length || !summary.target ? (
            <AppText className="text-sm text-foreground-muted" numberOfLines={expanded ? undefined : 2}>
              {target}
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
        questions.map(({ key, question, resolved, others }) => (
          <View key={key} className="gap-1 border-t border-border-subtle p-3">
            {questions.length > 1 && <AppText selectable>{question.question}</AppText>}
            {resolved?.deferred && <AppText>Left to the agent</AppText>}
            {resolved?.chosen.map((option) => (
              <AppText key={option.label} selectable className="font-t3-medium text-sm">
                ✓ {option.label}{option.description ? ` · ${option.description}` : ""}
              </AppText>
            ))}
            {!!resolved?.remark && <AppText selectable>{resolved.remark}</AppText>}
            {others.map((option, i) => (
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

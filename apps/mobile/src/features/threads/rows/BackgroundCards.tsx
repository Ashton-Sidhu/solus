import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { shownBackgroundRecords, type BackgroundItem } from "@solus/client-core/background-item";
import { MCP_TASKS, MCP_TASK_ANSWER, mcpTaskItem } from "@solus/client-core/mcp-task-row";
import { RESOURCE_WATCHES, resourceWatchItem } from "@solus/client-core/resource-watch-row";
import type { McpTask, McpTaskInput } from "@solus/contracts/integrations/mcp-task";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import {
  isQuestionAnswerReady,
  questionAnswers,
  questionDraft,
  questionItemId,
  questionOptionValue,
  toggleQuestionChoice,
  typeQuestionRemark,
  type QuestionDraft,
} from "../session-requests";

function TaskQuestion({
  input,
  submit,
}: {
  input: McpTaskInput;
  submit: (answers: Record<string, string>) => Promise<boolean>;
}) {
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { request } = input;
  const ready = !pending && isQuestionAnswerReady(request, drafts);
  async function send() {
    if (!ready) return;
    setPending(true);
    setError("");
    try {
      if (!(await submit(questionAnswers(request, drafts)))) setError("This question has closed.");
    } catch {
      setError("Could not send the answer. Try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <View className="gap-2 rounded-xl border border-border bg-card p-3">
      {request.questions.map((question) => {
        const id = questionItemId(question);
        const draft = questionDraft(drafts, id);
        const update = (next: QuestionDraft) => setDrafts((current) => ({ ...current, [id]: next }));
        return (
          <View key={id} className="gap-1">
            <AppText className="font-t3-medium">{question.question}</AppText>
            {question.options.map((option) => {
              const value = questionOptionValue(option);
              const selected = draft.chosen.includes(value);
              return (
                <Pressable
                  key={value}
                  accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                  accessibilityState={{ checked: selected }}
                  disabled={pending}
                  onPress={() => update(toggleQuestionChoice(question, draft, value))}
                  className="min-h-11 justify-center rounded-lg px-2 active:bg-subtle"
                >
                  <AppText>
                    {selected ? "✓ " : ""}
                    {option.label}
                  </AppText>
                  {!!option.description && (
                    <AppText className="text-xs text-foreground-muted">{option.description}</AppText>
                  )}
                </Pressable>
              );
            })}
            <TextInput
              accessibilityLabel={question.question}
              editable={!pending}
              value={draft.remark}
              onChangeText={(text) => update(typeQuestionRemark(draft, text))}
              className="min-h-11 rounded-lg bg-subtle px-2 text-foreground"
              placeholder="Your answer"
            />
          </View>
        );
      })}
      {!!error && <AppText accessibilityRole="alert">{error}</AppText>}
      <Pressable
        accessibilityRole="button"
        disabled={!ready}
        onPress={send}
        className="min-h-11 justify-center disabled:opacity-50"
      >
        <AppText className="font-t3-medium">{pending ? "Sending…" : "Send answer"}</AppText>
      </Pressable>
    </View>
  );
}

function BackgroundCard({
  store,
  item,
  stop,
  task,
}: {
  store: ConversationStore;
  item: BackgroundItem;
  stop: () => Promise<void>;
  task?: McpTask;
}) {
  const [answering, setAnswering] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = task?.input?.[0];
  const mayDrive = store.controller.mayDrive;
  async function cancel() {
    if (!store.controller.mayDrive || pending) return;
    setPending(true);
    setFailed(false);
    try {
      await stop();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <View className="py-1">
      <View className="min-h-12 flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <AppText className="font-t3-medium text-sm">{item.label}</AppText>
          <AppText className="text-xs text-foreground-muted">{item.detail}</AppText>
        </View>
        {mayDrive &&
          item.actions.map((action) => (
            <Pressable
              key={action.id}
              accessibilityRole="button"
              disabled={pending}
              className="min-h-11 justify-center px-1"
              onPress={action.id === MCP_TASK_ANSWER.id ? () => setAnswering(!answering) : cancel}
            >
              <AppText className="font-t3-medium text-sm">
                {pending && action.stops ? action.busyLabel : action.label}
              </AppText>
            </Pressable>
          ))}
      </View>
      {failed && <AppText accessibilityRole="alert">Could not stop this task. Try again.</AppText>}
      {mayDrive && answering && task && input && !task.cancelling && (
        <TaskQuestion
          key={input.key}
          input={input}
          submit={async (answers) => {
            const taken =
              store.controller.mayDrive && (await store.controller.mcpTasks.answer(task, input.key, answers));
            if (taken) setAnswering(false);
            return taken;
          }}
        />
      )}
    </View>
  );
}

export function BackgroundCards({ store, since }: { store: ConversationStore; since: number }) {
  const { mcpTasks, resourceWatches } = store.controller;
  const tasks = useListened(mcpTasks.changes, () => mcpTasks.list);
  const watches = useListened(resourceWatches.changes, () => resourceWatches.list);
  return (
    <>
      {shownBackgroundRecords(MCP_TASKS, tasks, since).map((task) => (
        <BackgroundCard
          key={task.id}
          store={store}
          item={mcpTaskItem(task)}
          task={task}
          stop={() => mcpTasks.cancel(task)}
        />
      ))}
      {shownBackgroundRecords(RESOURCE_WATCHES, watches, since).map((watch) => (
        <BackgroundCard
          key={watch.id}
          store={store}
          item={resourceWatchItem(watch)}
          stop={() => resourceWatches.stop(watch)}
        />
      ))}
    </>
  );
}

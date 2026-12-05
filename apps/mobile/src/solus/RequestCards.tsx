import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { attachmentRoute } from "./upload-attachment-id";
import { useRef, useState } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import type { User } from "@solus/contracts/user";
import { remindLabel, waitingForLabel } from "@solus-mobile/features/conversation/lib/turn-author";
import { Alert, Pressable, View } from "react-native";
import { ApprovalCardView } from "../features/threads/PendingApprovalCard";
import { LinkRequestCard } from "../features/threads/LinkRequestCard";
import { HostProvidersCard } from "../features/threads/HostProvidersCard";
import { CloudMachineCard } from "../features/threads/CloudMachineCard";
import { ContinueHostRequestCard } from "../features/threads/ContinueHostRequestCard";
import { requestExpiryText } from "@solus/contracts/types";
import { PendingSecretCard } from "@solus-mobile/features/threads/PendingSecretCard";
import { ThreadMcpPipDock } from "@solus-mobile/features/threads/ThreadMcpPipDock";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { PlanCard } from "./PlanCard";

export function RequestCards({
  store,
  meta,
  draft,
}: {
  store: ConversationStore;
  meta: ConversationMeta;
  draft: boolean;
}) {
  const navigation = useNavigation();
  const keyboardVisible = useKeyboardState((state) => state.height > 0);
  const fileChips = meta.attachments.filter(
    (a) => !a.localUri && !(a.kind === "image" && a.dataUrl),
  );
  const pendingFileCount = meta.uploading - meta.pendingImages.length - meta.pendingVideos.length;
  return (
    <>
      <ThreadMcpPipDock store={store} isKeyboardVisible={keyboardVisible} />
      {fileChips.length || pendingFileCount ? (
        <View className="flex-row flex-wrap gap-2 px-4">
          {fileChips.map((a) => (
            <View key={a.id} className="flex-row items-center rounded-xl bg-card">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={a.name}
                onPress={() =>
                  navigation.navigate(draft ? "NewTaskAttachment" : "ThreadAttachment", {
                    ...attachmentRoute(
                      store.controller.hostId,
                      store.controller.run.sessionId,
                      a.hostPath,
                      a.name,
                      a.mimeType,
                      a.size,
                    ),
                    hostUploadId: a.id,
                  })
                }
              >
                <AppText className="px-3 py-2">{a.name}</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${a.name}`}
                onPress={() => store.controller.removeAttachment(a.id)}
              >
                <AppText className="px-2 py-2">×</AppText>
              </Pressable>
            </View>
          ))}
          {pendingFileCount > 0 && <AppText>Uploading {pendingFileCount}…</AppText>}
        </View>
      ) : null}
    </>
  );
}

export function RequestPanels({
  store,
  meta,
  showPermission = true,
  respondToPermission,
  respondingPermissionId,
  waitingQuestion,
}: {
  store: ConversationStore;
  meta: ConversationMeta;
  showPermission?: boolean;
  /** A question of another person's turn: the reader sees it but cannot answer it. */
  waitingQuestion?: PendingQuestion;
  respondToPermission?: (requestId: string, optionId: string) => Promise<boolean>;
  respondingPermissionId?: string | null;
}) {
  const { responding, submit } = useRequestResponse(store);
  const permission = showPermission
    ? meta.permissions.find((p) => !p.expired) ?? meta.permissions[0]
    : undefined;
  const permissionWaitsOn = permission ? store.controller.requestWaitsOn(permission) : null;
  const questionWaitsOn = waitingQuestion ? store.controller.requestWaitsOn(waitingQuestion) : null;
  const firstAllow =
    permission?.options.find((option) => option.kind?.startsWith("allow"))?.id ??
    permission?.options[0]?.id;
  const answerPermission = (id: string, optionId: string) =>
    submit(id, () => respondToPermission
      ? respondToPermission(id, optionId)
      : store.controller.answerPermission(id, optionId));
  return (
    <>
      {permission ? (
        <ApprovalCardView
          key={permission.questionId}
          title={permission.toolName}
          detail={permission.description ?? undefined}
          waiting={permissionWaitsOn ? (
            <WaitingForAuthor store={store} questionId={permission.questionId} author={permissionWaitsOn} />
          ) : undefined}
          canRespond={!permission.expired}
          expiredReason={permission.expired ? requestExpiryText(permission.expired) : undefined}
          mayApprove={store.controller.mayApprove}
          disabled={responding !== null || Boolean(respondingPermissionId)}
          options={permission.options.map((option) => ({
            id: option.id,
            label: option.label,
            tone:
              option.kind === "deny" || option.kind?.startsWith("reject")
                ? "danger"
                : option.id === firstAllow
                  ? "primary"
                  : "secondary",
            respond: () => answerPermission(permission.questionId, option.id),
          }))}
        />
      ) : null}
      {waitingQuestion && questionWaitsOn ? (
        <WaitingQuestionCard
          key={waitingQuestion.questionId}
          store={store}
          question={waitingQuestion}
          author={questionWaitsOn}
        />
      ) : null}
      {meta.pendingPlan && (
        <PlanCard key={meta.pendingPlan.id} store={store} plan={meta.pendingPlan} />
      )}
      {meta.agentPlans.map((plan) => (
        <PlanCard
          key={JSON.stringify([plan.targetSessionId, plan.messageId])}
          store={store}
          plan={plan}
        />
      ))}
    </>
  );
}

/** A question that only the author of its turn can answer: the reader sees what it asks. */
function WaitingQuestionCard({ store, question, author }: {
  store: ConversationStore;
  question: PendingQuestion;
  author: User;
}) {
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      {question.questions.map((item, index) => (
        <View key={index} className="gap-1">
          {item.header ? (
            <AppText className="font-t3-bold text-xs uppercase tracking-[1px] text-foreground-muted">
              {item.header}
            </AppText>
          ) : null}
          <AppText className="font-sans text-sm leading-5 text-foreground">{item.question}</AppText>
        </View>
      ))}
      <WaitingForAuthor store={store} questionId={question.questionId} author={author} />
    </View>
  );
}

/**
 * Shows that another person must answer a card, because the card is part of
 * their turn (docs/plans/provider-terms-compliance.md decision 4). The reader
 * can remind them once.
 */
function WaitingForAuthor({ store, questionId, author }: {
  store: ConversationStore;
  questionId: string;
  author: User;
}) {
  const mayRemind = useListened(store.meta, () => store.controller.mayDrive);
  const [phase, setPhase] = useState<"idle" | "sending" | "reminded">("idle");
  const [error, setError] = useState<string | null>(null);
  const remind = async () => {
    setPhase("sending");
    setError(null);
    try {
      const reminded = await store.controller.remindRequest(questionId);
      setPhase(reminded ? "reminded" : "idle");
      if (!reminded) setError("This request is no longer open.");
    } catch (cause) {
      setPhase("idle");
      setError(cause instanceof Error ? cause.message : "Could not send the reminder.");
    }
  };
  return (
    <View className="gap-2">
      <AppText className="font-sans text-sm text-foreground-secondary">{waitingForLabel(author)}</AppText>
      {mayRemind ? (
        <Button
          label={phase === "reminded" ? "Reminded" : remindLabel(author)}
          tone="secondary"
          loading={phase === "sending"}
          disabled={phase !== "idle"}
          onPress={() => void remind()}
          fullWidth
        />
      ) : null}
      {error ? <AppText className="font-sans text-xs text-danger-foreground">{error}</AppText> : null}
    </View>
  );
}

function useRequestResponse(store: ConversationStore) {
  const lock = useRef(false);
  const [responding, setResponding] = useState<string | null>(null);
  const submit = async (id: string, answer: () => Promise<boolean>) => {
    if (lock.current || !store.controller.mayApprove) return;
    lock.current = true;
    setResponding(id);
    try {
      await answer();
    } catch {
      Alert.alert("Could not send response", "Check the host connection and try again.");
    } finally {
      lock.current = false;
      setResponding(null);
    }
  };
  return { responding, submit };
}

export function TranscriptQuestion({ store, question, answers }: {
  store: ConversationStore;
  question: PendingQuestion;
  /** An answered `continue-host` card's answers. */
  answers?: Readonly<Record<string, string>>;
}) {
  const { responding, submit } = useRequestResponse(store);
  const mayApprove = useListened(store.meta, () => store.controller.mayApprove);
  const mayPrompt = useListened(store.meta, () => store.controller.mayDrive);
  const hasUnsentPrompts = useListened(store.meta, () => store.controller.hasUnsentPrompts);
  const waitsOn = question.expired ? null : store.controller.requestWaitsOn(question);
  // Only the author of the card's turn answers it.
  const mayDrive = mayApprove && !waitsOn;
  return (
    <>
      {question.kind === "secret" && (
        <PendingSecretCard
          request={question}
          hostId={store.controller.hostId}
          responding={responding !== null}
          mayDrive={mayDrive}
          onSubmit={(values) =>
            submit(question.questionId, () =>
              store.controller.answerSecretRequest(question.questionId, values),
            )
          }
        />
      )}
      {question.kind === "host-link" && (
        <LinkRequestCard
          question={question}
          sessionHostId={store.controller.hostId}
          responding={responding !== null}
          mayDrive={mayDrive}
          onAnswer={(answers) =>
            submit(question.questionId, () =>
              store.controller.answerQuestion(question.questionId, answers),
            )
          }
        />
      )}
      {question.kind === "host-providers" && question.hostProviders && (
        <HostProvidersCard
          question={question}
          ask={question.hostProviders}
          responding={responding !== null}
          mayDrive={mayDrive}
          onAnswer={(answers) =>
            submit(question.questionId, () =>
              store.controller.answerQuestion(question.questionId, answers),
            )
          }
        />
      )}
      {question.kind === "cloud-machine" && question.cloudMachine && (
        <CloudMachineCard
          question={question}
          ask={question.cloudMachine}
          responding={responding !== null}
          mayDrive={mayDrive}
          onAnswer={(answers) =>
            submit(question.questionId, () =>
              store.controller.answerQuestion(question.questionId, answers),
            )
          }
        />
      )}
      {question.kind === "continue-host" && (
        <ContinueHostRequestCard
          question={question}
          answers={answers}
          responding={responding !== null}
          // The answer needs `drive.approve`; the continuation it starts needs `drive.prompt`.
          mayDrive={mayDrive && mayPrompt}
          hasUnsentPrompts={hasUnsentPrompts}
          onAnswer={(answers) =>
            submit(question.questionId, () =>
              store.controller.answerQuestion(question.questionId, answers),
            )
          }
        />
      )}
      {waitsOn ? (
        <WaitingForAuthor store={store} questionId={question.questionId} author={waitsOn} />
      ) : null}
    </>
  );
}

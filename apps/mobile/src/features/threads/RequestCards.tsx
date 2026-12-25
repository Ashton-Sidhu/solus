import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { attachmentRoute } from "./upload-attachment-id";
import { useRef, useState } from "react";
import { settle } from "@solus-mobile/lib/settle";
import { useKeyboardState } from "react-native-keyboard-controller";
import { AppText } from "../../components/ui/AppText";
import type { User } from "@solus/contracts/user";
import { Alert, Pressable, View } from "react-native";
import { PendingApprovalCard, WaitingForAuthor } from "./PendingApprovalCard";
import { useWaitingPermission, useWaitingQuestion } from "./session-requests";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { LinkRequestCard } from "./LinkRequestCard";
import { HostProvidersCard } from "./HostProvidersCard";
import { CloudMachineCard } from "./CloudMachineCard";
import { ContinueHostRequestCard } from "./ContinueHostRequestCard";
import { PendingSecretCard } from "@solus-mobile/features/threads/PendingSecretCard";
import { ThreadMcpPipDock } from "@solus-mobile/features/threads/ThreadMcpPipDock";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { PlanCard } from "./PlanCard";
import { AgentAuthCard } from "./AgentAuthCard";
import { ConnectRequestCard } from "./ConnectRequestCard";

function McpPipDock({ store }: { store: ConversationStore }) {
  const keyboardVisible = useKeyboardState((state) => state.height > 0);
  return <ThreadMcpPipDock store={store} isKeyboardVisible={keyboardVisible} />;
}

const selectAttachments = (meta: ConversationMeta) => meta.attachments;
const selectPendingFileCount = (meta: ConversationMeta) =>
  meta.uploading - meta.pendingImages.length - meta.pendingVideos.length;
const selectPendingPlan = (meta: ConversationMeta) => meta.pendingPlan;
const selectAgentPlans = (meta: ConversationMeta) => meta.agentPlans;

export function RequestCards({ store, draft }: { store: ConversationStore; draft: boolean }) {
  const navigation = useNavigation();
  const attachments = useConversationMeta(store, selectAttachments);
  const pendingFileCount = useConversationMeta(store, selectPendingFileCount);
  const fileChips = attachments.filter(
    (a) => !a.localUri && !(a.kind === "image" && a.dataUrl),
  );
  return (
    <>
      <McpPipDock store={store} />
      <AgentAuthCard store={store} />
      {draft ? null : <ConnectRequestCard store={store} />}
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
          {pendingFileCount > 0 && (
            <View className="flex-row items-center rounded-xl bg-card">
              <AppText className="px-3 py-2 text-foreground-muted">Uploading {pendingFileCount}…</AppText>
            </View>
          )}
        </View>
      ) : null}
    </>
  );
}

export function RequestPanels({ store }: { store: ConversationStore }) {
  const permission = useWaitingPermission(store);
  const question = useWaitingQuestion(store);
  const pendingPlan = useConversationMeta(store, selectPendingPlan);
  const agentPlans = useConversationMeta(store, selectAgentPlans);
  const questionWaitsOn = question ? store.controller.requestWaitsOn(question) : null;
  return (
    <>
      {permission ? (
        <PendingApprovalCard key={permission.questionId} store={store} permission={permission} />
      ) : null}
      {question && questionWaitsOn ? (
        <WaitingQuestionCard
          key={question.questionId}
          store={store}
          question={question}
          author={questionWaitsOn}
        />
      ) : null}
      {pendingPlan && <PlanCard key={pendingPlan.id} store={store} plan={pendingPlan} />}
      {agentPlans.map((plan) => (
        <PlanCard
          key={JSON.stringify([plan.targetSessionId, plan.messageId])}
          store={store}
          plan={plan}
        />
      ))}
    </>
  );
}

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

function useRequestResponse(store: ConversationStore) {
  const lock = useRef(false);
  const [responding, setResponding] = useState<string | null>(null);
  const submit = async (id: string, answer: () => Promise<boolean>) => {
    if (lock.current || !store.controller.mayApprove) return;
    lock.current = true;
    setResponding(id);
    const result = await settle(answer);
    if (!result.ok) Alert.alert("Could not send response", "Check the host connection and try again.");
    lock.current = false;
    setResponding(null);
  };
  return { responding, submit };
}

export function TranscriptQuestion({ store, question }: {
  store: ConversationStore;
  question: PendingQuestion;
}) {
  const { responding, submit } = useRequestResponse(store);
  const mayApprove = useListened(store.meta, () => store.controller.mayApprove);
  const mayPrompt = useListened(store.meta, () => store.controller.mayDrive);
  const hasUnsentPrompts = useListened(store.meta, () => store.controller.hasUnsentPrompts);
  const waitsOn = question.expired ? null : store.controller.requestWaitsOn(question);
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
          responding={responding !== null}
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

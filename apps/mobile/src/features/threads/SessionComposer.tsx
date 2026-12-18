import { memo, useMemo, type ReactNode, type RefObject } from "react";
import { useGT } from "gt-react-native";
import { connectionNeededIn, sendsOrConnects } from "@solus/client-core/agent-connection";
import { seatProviderSchema } from "@solus/contracts/seats";
import { AGENT_LABELS, isSessionBusyStatus } from "@solus/contracts/types";
import { videoMimeType } from "@solus/contracts/media-types";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta, useFeedSummary } from "@solus-mobile/features/conversation/feed/use-feed";
import {
  selectAttachments,
  selectFailedAttachments,
  selectHostAttachmentCount,
  selectIsBusy,
  selectIsCompacting,
  selectIsSteerable,
  selectMediaOrder,
  selectPendingImages,
  selectPendingVideos,
  selectProvider,
  selectQueueHeld,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import { queueAfterTurnPlaceholder } from "@solus-mobile/features/conversation/lib/turn-author";
import type { FollowUpAction } from "@solus-mobile/features/composer/composer-send";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { composerUploadMedia } from "./upload-images";
import { useHostMachine } from "./use-host-machine";
import type { HostConnectionPhase } from "./floating-working-status";
import { ThreadComposer } from "./ThreadComposer";
import type { SessionComposerActions } from "./use-session-composer";

const selectOthersTurnAuthor = (store: ConversationStore) => (meta: ConversationMeta) =>
  isSessionBusyStatus(meta.status) ? store.controller.othersTurnAuthor : null;

function useHostMedia(store: ConversationStore, sessionId: string, actions: SessionComposerActions) {
  const attachments = useConversationMeta(store, selectAttachments);
  const pendingImages = useConversationMeta(store, selectPendingImages);
  const pendingVideos = useConversationMeta(store, selectPendingVideos);
  const failed = useConversationMeta(store, selectFailedAttachments);
  const order = useConversationMeta(store, selectMediaOrder);
  const count = useConversationMeta(store, selectHostAttachmentCount);
  const { edit } = actions;
  const uploads = edit?.uploads;
  const media = useMemo(
    () =>
      uploads
        ? uploads.flatMap((upload): DraftComposerAttachment[] => {
            if (upload.type === "image") {
              return [{
                type: "image",
                id: upload.id,
                name: upload.name,
                sizeBytes: upload.size ?? 0,
                mimeType: upload.mimeType || "image/png",
                previewUri: upload.previewUri,
              }];
            }
            const mimeType = videoMimeType(upload);
            return mimeType
              ? [{
                  type: "file",
                  id: upload.id,
                  name: upload.name,
                  sizeBytes: upload.size ?? 0,
                  mimeType,
                  fileUri: upload.previewUri,
                }]
              : [];
          })
        : composerUploadMedia(sessionId, attachments, pendingImages, pendingVideos, failed, order),
    [uploads, sessionId, attachments, pendingImages, pendingVideos, failed, order],
  );
  return { media, count: edit ? edit.uploads.length + Number(edit.picking) : count };
}

export interface SessionComposerProps {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly sessionId: string;
  readonly actions: SessionComposerActions;
  readonly isDraft: boolean;
  readonly canOperate: boolean;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly connectionState: HostConnectionPhase;
  readonly hostLabel: string;
  readonly requestShown: boolean;
  readonly redirectsApproval: boolean;
  readonly permissionTakesFeedback: boolean;
  readonly canStop: boolean;
  readonly onStop: () => void;
  readonly sendBlockedReason: string | null;
  readonly interactionLocked?: boolean;
  readonly hidden: boolean;
  readonly bottomInset: number;
  readonly onSend: (action?: FollowUpAction, stillSendable?: () => boolean, advance?: boolean) => Promise<string | null>;
  readonly onShowUsageLimits: () => void;
  readonly onHeightChange: (height: number) => void;
  readonly onEditorFocusChange: (focused: boolean) => void;
}

export const SessionComposer = memo(function SessionComposer(props: SessionComposerProps) {
  const gt = useGT();
  const { store, hostId, sessionId, actions } = props;
  const { controller } = store;
  const hostMedia = useHostMedia(store, sessionId, actions);
  const provider = useConversationMeta(store, selectProvider);
  const workingDirectory = useConversationMeta(store, selectWorkingDirectory);
  const busy = useConversationMeta(store, selectIsBusy);
  const steerable = useConversationMeta(store, selectIsSteerable);
  const isCompacting = useConversationMeta(store, selectIsCompacting);
  const queueHeld = useConversationMeta(store, selectQueueHeld);
  const othersTurnAuthor = useConversationMeta(store, useMemo(() => selectOthersTurnAuthor(store), [store]));
  const hasCompactablePrompt = useFeedSummary(store.feed).hasCompactablePrompt;
  const machine = useHostMachine(hostId);
  const edit = actions.edit;
  const seatProvider = seatProviderSchema.safeParse(provider);
  const connectToSend = seatProvider.success && controller.mayDrive &&
    sendsOrConnects({ needsConnection: connectionNeededIn(machine, provider, workingDirectory), isBusy: busy }) === "connect"
    ? {
        provider: seatProvider.data,
        label: seatProvider.data === "codex" ? "Sign in with ChatGPT" : `Connect ${AGENT_LABELS[seatProvider.data]} to send`,
        onPress: () => void controller.auth.run({ kind: "login", provider: seatProvider.data }, workingDirectory),
      }
    : null;
  const queuedEdit = useMemo(
    () => edit === null
      ? null
      : { edit, saving: edit.saving, onRemoveExistingAttachment: actions.removeEditAttachment },
    [edit, actions.removeEditAttachment],
  );
  return (
    <ThreadComposer
      store={store}
      hostId={hostId}
      sessionId={sessionId}
      isDraft={props.isDraft}
      canOperateThread={props.canOperate}
      editorRef={props.editorRef}
      placeholder={
        props.redirectsApproval
          ? gt("Send feedback to decline this request")
          : queueAfterTurnPlaceholder(othersTurnAuthor) ?? gt("Ask anything")
      }
      contentMaxWidth={props.contentMaxWidth}
      draftControls={props.draftControls}
      connectionState={props.connectionState}
      compactBeforeSend={null}
      connectToSend={connectToSend}
      hasCompactableConversation={hasCompactablePrompt && !isCompacting}
      offersSideChat={
        actions.offersSideChat && !props.isDraft && props.canOperate && edit === null && !props.requestShown
      }
      redirectsApproval={props.redirectsApproval}
      canStopThread={props.canStop}
      sendBlockedReason={props.sendBlockedReason}
      interactionLocked={props.interactionLocked}
      draftKey={actions.composerKey}
      followUpBehavior={props.redirectsApproval ? "steer" : actions.followUpBehavior}
      canSteerActiveTurn={othersTurnAuthor === null && (steerable || props.permissionTakesFeedback)}
      hidden={props.hidden}
      queuedEdit={queuedEdit}
      bottomInset={props.bottomInset}
      onChangeDraftMessage={actions.changeDraftText}
      hostAttachmentCount={hostMedia.count}
      hostMedia={hostMedia.media}
      onPickDraftMedia={actions.pickMedia}
      onPickDraftFiles={actions.pickFiles}
      onAttachRecording={props.requestShown ? undefined : actions.attachRecording}
      onNativePasteImages={actions.pasteImages}
      onSecurePastedKey={(value) => controller.securePastedKey(value)}
      onSaveHostDraftImage={actions.saveDraftImage}
      onRetryHostAttachment={actions.retryAttachment}
      onRemoveDraftImage={actions.removeAttachment}
      onStopThread={props.onStop}
      onResumeQueue={queueHeld && controller.mayDrive ? () => controller.changeQueue({ kind: "resume" }) : null}
      onSendMessage={props.onSend}
      onShowUsageLimits={props.onShowUsageLimits}
      onHeightChange={props.onHeightChange}
      onEditorFocusChange={props.onEditorFocusChange}
    />
  );
});

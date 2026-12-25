import { beginHostQueuedRunEdit, hostQueueAttachments } from "./queued-edit-host";
import { isUploadImage, queueChatAttachment, uploadImagePreview } from "./upload-images";
import { resolveConversationImage } from "./session-media";
import { solus } from "../../runtime";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionStore } from "@solus-mobile/features/conversation/use-session-store";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { Listeners } from "@solus-mobile/lib/listeners";
import { isSteerableStatus } from "@solus/contracts/types";
import { canEditQueuedPrompt, type SessionQueueSnapshot } from "@solus/contracts/session-queue";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { queuedRunEditBlockedReason } from "@solus-mobile/lib/client/queuedRunEdit";
import { Image } from "expo-image";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useQueuedRunEdit, type QueuedEditAttachment } from "./queued-edit";
import { useQueuedAttachmentImage } from "./ComposerQueuedEdit";
import {
  REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
  resolveThreadQueueRowControls,
} from "./threadQueueControlPresentation";

const REMOVE_ACTION_WIDTH = 76;
const THUMBNAIL_LIMIT = 3;
const EMPTY_QUEUE: SessionQueueSnapshot = { held: false, entries: [] };
const quiet = new Listeners();

type QueueTarget = { readonly environmentId: string; readonly threadId: string };
type QueueAction = "steer" | "edit" | "remove";

function resolveQueueImage(store: ConversationStore) {
  return (path: string, refresh?: boolean) =>
    resolveConversationImage(store, path, refresh).then((source) => source.uri);
}

export function ThreadQueueSheet({ route }: StaticScreenProps<QueueTarget>) {
  const theme = useUniwindTheme();
  const target = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const store = useSessionStore(solus, target.environmentId, target.threadId);
  const meta = store?.meta ?? quiet;
  const queue = useListened(meta, () => store?.metaSnapshotOf().queue ?? EMPTY_QUEUE);
  const steerable = useListened(
    meta,
    () => store !== null && isSteerableStatus(store.metaSnapshotOf().status),
  );
  const openQuestionCount = useListened(
    meta,
    () => store?.metaSnapshotOf().questions.filter((question) => !question.expired).length ?? 0,
  );
  const mayChangeQueue = useListened(meta, () => store?.controller.mayDrive ?? false);
  const canPromoteToSteer = !queue.held && steerable;
  const threadKey = scopedThreadKey(target.environmentId, target.threadId);
  const editing = useQueuedRunEdit(threadKey);
  const editBlockedReason = queuedRunEditBlockedReason({ openQuestionCount }, m);
  const [resuming, setResuming] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const busyRef = useRef(false);
  const queuedRuns = useMemo(
    () =>
      store === null
        ? []
        : queue.entries.map((entry) => ({
            entry,
            attachments: hostQueueAttachments(entry)
              .map((attachment) =>
                queueChatAttachment(attachment, resolveQueueImage(store), target.threadId),
            ),
          })),
    [store, queue, target.threadId],
  );

  const hadQueuedRuns = useRef(queuedRuns.length > 0);
  useEffect(() => {
    if (queuedRuns.length > 0) {
      hadQueuedRuns.current = true;
      return;
    }
    if (hadQueuedRuns.current) navigation.goBack();
  }, [navigation, queuedRuns.length]);

  const act = async (queueId: string, action: QueueAction) => {
    if (busyRef.current || store === null || !store.controller.mayDrive) return;
    const entry = store.metaSnapshotOf().queue.entries.find((item) => item.queueId === queueId);
    if (!entry) return;
    if (action === "edit") {
      if (editBlockedReason !== null) return;
      if (beginHostQueuedRunEdit(store, queueId, resolveQueueImage(store))) {
        void Haptics.selectionAsync();
        navigation.goBack();
      }
      return;
    }
    busyRef.current = true;
    setBusyQueueId(queueId);
    void Haptics.selectionAsync();
    try {
      await store.controller.changeQueue({
        kind: action,
        queueId,
        revision: entry.revision ?? 0,
      });
    } catch (error) {
      Dialog.alert(gt("Queue"), String(error));
    } finally {
      busyRef.current = false;
      setBusyQueueId(null);
    }
  };

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="px-5 pb-6"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      {queue.held && queuedRuns.length > 0 ? (
        <View className="gap-2 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Queue paused</T>
          </Text>
          <Button
            label={gt("Resume queue")}
            disabled={resuming || busyQueueId !== null || !mayChangeQueue}
            onPress={async () => {
              if (busyRef.current || store === null || !store.controller.mayDrive) return;
              busyRef.current = true;
              setResuming(true);
              try {
                await store.controller.changeQueue({ kind: "resume" });
              } catch (error) {
                Dialog.alert(gt("Queue"), String(error));
              } finally {
                busyRef.current = false;
                setResuming(false);
              }
            }}
          />
        </View>
      ) : null}
      {editBlockedReason !== null && queuedRuns.length > 0 ? (
        <Text className="py-3 text-sm text-foreground-muted">{editBlockedReason}</Text>
      ) : null}
      {queuedRuns.length === 0 ? (
        <Text className="pt-6 text-center text-sm text-foreground-muted">
          <T>No messages waiting in this queue.</T>
        </Text>
      ) : null}
      {queuedRuns.map(({ entry, attachments }, index) => {
        const controls = resolveThreadQueueRowControls({
          busy: busyQueueId !== null || !mayChangeQueue,
          canPromoteToSteer,
          editBlocked: editBlockedReason !== null,
          isEditing: editing?.runId === entry.queueId,
          isOwnMessage: canEditQueuedPrompt(entry),
          text: entry.text,
        });
        const title =
          controls.displayText ||
          (attachments.length > 0 ? gt("Attachments") : gt("Queued message"));
        return (
          <View key={entry.queueId} className="flex-row items-center border-b border-border bg-sheet">
            <QueueRowSwipeable
              enabled={busyQueueId === null && controls.canDismiss}
              background={theme["--color-sheet"]}
              onRemove={() => void act(entry.queueId, "remove")}
            >
              <View className="flex-row items-center">
                <Menu
                  accessibilityLabel={gt("Actions for queued message {number}", {
                    number: index + 1,
                  })}
                  shouldOpenOnLongPress
                  style={{ flex: 1 }}
                  actions={[
                    ...(canPromoteToSteer
                      ? [
                          {
                            id: "steer",
                            title: gt("Send now"),
                            attributes: { disabled: !controls.canSend },
                            image: "arrow.up",
                          },
                        ]
                      : []),
                    {
                      id: "edit",
                      title: gt("Edit", { $context: "verb, menu action" }),
                      attributes: { disabled: !controls.canEdit },
                      image: "pencil",
                    },
                    {
                      id: "remove",
                      title: gt("Remove", { $context: "verb, menu action" }),
                      attributes: { disabled: !controls.canDismiss, destructive: true },
                    },
                  ]}
                  onPressAction={({ nativeEvent }) =>
                    void act(entry.queueId, nativeEvent.event as QueueAction)
                  }
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={title}
                    accessibilityHint={
                      controls.canEdit
                        ? gt("Opens this message in the composer for editing")
                        : (editBlockedReason ?? undefined)
                    }
                    disabled={!controls.canEdit}
                    onPress={() => void act(entry.queueId, "edit")}
                    className="min-h-14 flex-row items-center gap-2.5 py-2.5 active:opacity-70"
                  >
                    <QueueAttachmentThumbnails
                      threadId={target.threadId}
                      environmentId={target.environmentId}
                      attachments={attachments}
                      onPressPreview={setPreviewFile}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        className={
                          controls.isEditing
                            ? "text-sm text-foreground-muted"
                            : "text-sm text-foreground"
                        }
                        numberOfLines={1}
                      >
                        {entry.suggestedBy === undefined ? null : (
                          <Text className="font-t3-medium text-adaptive-fuchsia-600-300">
                            {`${entry.suggestedBy.displayName}  `}
                          </Text>
                        )}
                        {entry.sender?.kind === "service" ? (
                          <Text className="font-t3-medium">{`${entry.sender.name}  `}</Text>
                        ) : null}
                        {title}
                      </Text>
                    </View>
                    {controls.isEditing ? (
                      <Text className="shrink-0 text-2xs uppercase tracking-wide text-primary">
                        {gt("Editing", {
                          $context: "status badge on the queued message being edited",
                        })}
                      </Text>
                    ) : null}
                  </Pressable>
                </Menu>
                {canPromoteToSteer ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Send now, queued message {number}", {
                      number: index + 1,
                    })}
                    disabled={!controls.canSend}
                    onPress={() => void act(entry.queueId, "steer")}
                    className="shrink-0 justify-center self-stretch pl-4 active:opacity-70 disabled:opacity-40"
                  >
                    <View className="min-h-9 flex-row items-center gap-1.5 rounded-full bg-primary px-4">
                      <SymbolView
                        name="arrow.up"
                        size={13}
                        tintColorClassName="accent-primary-foreground"
                      />
                      <Text className="font-t3-medium text-sm text-primary-foreground">
                        <T>Send now</T>
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </QueueRowSwipeable>
          </View>
        );
      })}
    </ScrollView>
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader
          title={gt("Queued", { $context: "title of the queued messages sheet" })}
          onClose={() => navigation.goBack()}
        />
        <ScreenContent>{content}</ScreenContent>
      </View>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </GestureHandlerRootView>
  );
}

function QueueRowSwipeable(props: {
  readonly enabled: boolean;
  readonly background: string;
  readonly onRemove: () => void;
  readonly children: React.ReactNode;
}) {
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const gt = useGT();
  const m = useMessages();
  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      enabled={props.enabled}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      failOffsetY={[-12, 12]}
      containerStyle={{ backgroundColor: props.background, flex: 1 }}
      childrenContainerStyle={{ backgroundColor: props.background }}
      onSwipeableOpen={(direction) => {
        if (direction !== "right") return;
        swipeableRef.current?.close();
        props.onRemove();
      }}
      renderRightActions={() => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={m(REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL)}
          disabled={!props.enabled}
          onPress={() => {
            swipeableRef.current?.close();
            props.onRemove();
          }}
          className="items-center justify-center bg-danger active:opacity-70 disabled:opacity-40"
          style={{ width: REMOVE_ACTION_WIDTH }}
        >
          <SymbolView name="trash" size={16} tintColorClassName="accent-danger-foreground" />
          <Text className="pt-1 text-2xs font-t3-medium text-danger-foreground">
            {gt("Remove", { $context: "verb, menu action" })}
          </Text>
        </Pressable>
      )}
    >
      {props.children}
    </ReanimatedSwipeable>
  );
}

function QueueAttachmentThumbnails(props: {
  readonly threadId: string;
  readonly environmentId: string;
  readonly attachments: ReadonlyArray<QueuedEditAttachment>;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const images = props.attachments.filter(isUploadImage);
  const gallery = images.map((image) =>
    uploadImagePreview(image, props.environmentId, props.threadId),
  );
  const shown = images.slice(0, THUMBNAIL_LIMIT);
  const overflow = props.attachments.length - shown.length;
  if (props.attachments.length === 0) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {shown.map((attachment, index) => (
        <QueueAttachmentThumbnail
          key={attachment.id}
          attachment={attachment}
          onPress={() => props.onPressPreview({ ...gallery[index]!, gallery })}
        />
      ))}
      {overflow > 0 ? (
        <View className="h-6 min-w-6 items-center justify-center rounded bg-subtle px-1">
          <Text className="text-2xs tabular-nums text-foreground-muted">
            {shown.length === 0 ? `${overflow}` : `+${overflow}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function QueueAttachmentThumbnail(props: {
  readonly attachment: QueuedEditAttachment;
  readonly onPress: () => void;
}) {
  const source = useQueuedAttachmentImage(props.attachment);
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt("Open {name}", { name: props.attachment.name })}
      hitSlop={6}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      {!source ? (
        <View className="h-6 w-6 rounded bg-subtle" />
      ) : (
        <Image
          source={source}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 24, height: 24, borderRadius: 4 }}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}

import { T, useGT, useMessages } from "gt-react-native";

import { Button } from "./ui/Button";
import * as Dialog from "./ui/Dialog";
import { useOpenPullRequest } from "../native/useOpenPullRequest";
import { filePreviewKind } from "@solus-mobile/lib/shared/filePreview";
import type { ComposerContextRecord } from "@solus-mobile/features/composer/composer-context";
import { formatAttachmentSize } from "@solus-mobile/lib/client/state/attachments";
import { videoMimeType } from "@solus-mobile/lib/shared/video";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ReviewCommentCard, useReviewCommentColors } from "../features/review/ReviewCommentCard";
import { reviewCommentRangeText } from "../features/review/reviewCommentSelection";
import {
  composerAttachmentInlineUri,
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import { contextImageGallery } from "../lib/contextImageGallery";
import { FilePreviewModal, type FilePreviewSource } from "./ui/FilePreviewModal";
import { VideoPreviewModal } from "./ui/VideoPreviewModal";
import { ComposerContextAttachment } from "./ComposerContextAttachment";
import { AppText as Text } from "./ui/AppText";
import { Sheet } from "./ui/Sheet";

function ContextField(props: { label: string; value: string }) {
  if (!props.value) return null;
  return (
    <View className="gap-1">
      <Text className="text-xs text-foreground-muted">{props.label}</Text>
      <Text selectable className="text-base text-foreground">
        {props.value}
      </Text>
    </View>
  );
}

function OpenedFilePreview(props: {
  readonly source: FilePreviewSource;
  readonly onRequestClose: () => void;
}) {
  const [source] = useState(props.source);
  return <FilePreviewModal source={source} onRequestClose={props.onRequestClose} />;
}

export function ComposerContextSheet(props: {
  readonly label: string;
  readonly record: ComposerContextRecord | undefined;
  readonly onClose: () => void;
  readonly onRemove?: () => void;
  readonly skill?: {
    readonly name: string;
    readonly description?: string;
    readonly onOpen?: () => void;
  };
  readonly onOpenThread?: (thread: { readonly environmentId: string; readonly threadId: string }) => void;
  readonly environmentId?: string;
  readonly projectId?: string;
  readonly records?: ReadonlyArray<ComposerContextRecord>;
  readonly attachments?: ReadonlyArray<DraftComposerAttachment>;
}) {
  const openPullRequest = useOpenPullRequest({
    context:
      props.environmentId && props.projectId
        ? { environmentId: props.environmentId, projectId: props.projectId }
        : undefined,
  });
  const gt = useGT();
  const messages = useMessages();
  const reviewColors = useReviewCommentColors();
  const insets = useSafeAreaInsets();
  const record = props.record;
  const localAttachment =
    record && "attachmentId" in record
      ? props.attachments?.find((entry) => entry.id === record.attachmentId)
      : undefined;
  const localFile =
    localAttachment && isFileBackedComposerAttachment(localAttachment)
      ? localAttachment
      : undefined;
  if (record && !("payload" in record) && (record.kind === "image" || record.kind === "file")) {
    const mimeType = videoMimeType(record) ?? record.mimeType;
    const previewKind = filePreviewKind(record, { richDocuments: false });
    const resource = {
      _tag: "attachment" as const,
      attachmentId: record.attachmentId,
      fileName: record.name,
      mimeType,
    };
    const remoteSource = props.environmentId
      ? { environmentId: props.environmentId, resource }
      : null;
    if (videoMimeType(record)) {
      if (localFile?.type === "file") {
        return (
          <VideoPreviewModal
            source={{ type: "local", attachment: localFile }}
            onRequestClose={props.onClose}
          />
        );
      }
      if (remoteSource && !localFile) {
        return (
          <VideoPreviewModal
            source={{
              type: "media",
              name: record.name,
              mimeType,
              ...remoteSource,
              actionsSource: { name: record.name, mimeType, ...remoteSource },
            }}
            onRequestClose={props.onClose}
          />
        );
      }
    } else if (record.kind === "image" || previewKind === "image" || previewKind === "pdf") {
      const inlineUri = composerAttachmentInlineUri(localAttachment);
      const source = localFile
        ? { attachment: localFile }
        : inlineUri
          ? { uri: inlineUri }
          : remoteSource;
      if (source) {
        return (
          <OpenedFilePreview
            key={record.contextId}
            source={{
              kind: record.kind === "image" || previewKind === "image" ? "image" : "pdf",
              name: record.name,
              ...source,
              gallery: contextImageGallery(
                props.records ?? [],
                props.attachments ?? [],
                props.environmentId,
              ),
              actionsSource: { name: record.name, mimeType, ...source },
            }}
            onRequestClose={props.onClose}
          />
        );
      }
    }
  }
  const attachmentRecord = record && "attachmentId" in record ? record : undefined;
  const pullRequestUrl =
    record?.kind === "review-comment" && "pullRequest" in record
      ? record.pullRequest?.url
      : undefined;
  const term = "pr";
  return (
    <Sheet title={props.label} onClose={props.onClose}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          gap: 16,
          paddingBottom: Math.max(20, insets.bottom),
        }}
      >
        {!record && props.skill ? (
          <View className="gap-3">
            <ContextField
              label={gt("Skill", { $context: "agent skill" })}
              value={props.skill.name}
            />
            <ContextField
              label={gt("Description")}
              value={props.skill.description || gt("No description is available for this skill.")}
            />
            {props.skill.onOpen ? (
              <Button
                label={gt("View instructions")}
                tone="secondary"
                onPress={props.skill.onOpen}
                fullWidth
              />
            ) : null}
          </View>
        ) : !record ? (
          <Text className="text-foreground">
            <T>
              Context unavailable. The reference was copied without its payload. Copy it again from
              the original message or remove it.
            </T>
          </Text>
        ) : "payload" in record ? (
          <Text className="text-foreground">
            <T>
              This context type is not supported by this version of the app. Its payload will be
              preserved when sent.
            </T>
          </Text>
        ) : (
          <>
            {record.kind === "review-comment" ? (
              <>
                {record.pullRequest ? (
                  <ContextField
                    label={`#${record.pullRequest.number} · ${
                      record.pullRequest.isDraft
                        ? gt("draft", { $context: "pull request state" })
                        : record.pullRequest.state === "open"
                          ? gt("open", { $context: "pull request state" })
                          : record.pullRequest.state === "closed"
                            ? gt("closed", { $context: "pull request state" })
                            : gt("merged", { $context: "pull request state" })
                    }`}
                    value={`${record.pullRequest.title}\n${record.pullRequest.headBranch} → ${record.pullRequest.baseBranch}`}
                  />
                ) : null}
                {!record.sectionId.startsWith("pull-request:") ? (
                  <>
                    <ReviewCommentCard
                      comment={{
                        ...record,
                        id: record.contextId,
                        rangeLabel: reviewCommentRangeText(record.rangeLabel, messages),
                      }}
                      colors={reviewColors}
                    />
                  </>
                ) : null}
              </>
            ) : null}
            {record.kind === "image" ? (
              <ContextField
                label={gt("File", { $context: "noun" })}
                value={`${record.mimeType} · ${formatAttachmentSize(record.sizeBytes, messages)}`}
              />
            ) : null}
            {record.kind === "thread" ? (
              <View className="gap-3">
                <ContextField label={gt("Thread", { $context: "noun" })} value={record.title} />
                {props.onOpenThread ? (
                  <Button
                    label={gt("Open thread")}
                    tone="secondary"
                    onPress={() =>
                      props.onOpenThread?.({
                        environmentId: record.environmentId,
                        threadId: record.threadId,
                      })
                    }
                    fullWidth
                  />
                ) : null}
              </View>
            ) : null}
          </>
        )}
        {attachmentRecord && "attachmentId" in attachmentRecord ? (
          <ComposerContextAttachment
            key={JSON.stringify([
              props.environmentId,
              attachmentRecord.attachmentId,
              props.attachments?.find((entry) => entry.id === attachmentRecord.attachmentId)
                ?.fileUri,
            ])}
            record={attachmentRecord}
            environmentId={props.environmentId}
            attachment={props.attachments?.find(
              (entry) => entry.id === attachmentRecord.attachmentId,
            )}
          />
        ) : null}
        {pullRequestUrl && /^https?:\/\//i.test(pullRequestUrl) ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => {
              props.onClose();
              void openPullRequest(pullRequestUrl).catch(() =>
                Dialog.alert(
                  gt(
                    "Could not open {term, select, mr {merge request} cr {change request} other {pull request}}",
                    { term },
                  ),
                  gt("Try again when connected."),
                ),
              );
            }}
            className="rounded-xl bg-subtle p-4"
          >
            <Text className="text-foreground">
              {gt(
                "Open {term, select, mr {merge request} cr {change request} other {pull request}}",
                { term },
              )}
            </Text>
          </Pressable>
        ) : null}
        {props.onRemove ? (
          <Button
            label={gt("Remove from draft")}
            tone="secondary"
            onPress={props.onRemove}
            fullWidth
          />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

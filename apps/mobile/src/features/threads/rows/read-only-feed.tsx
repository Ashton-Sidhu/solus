import { StackActions, useNavigation } from "@react-navigation/native";
import {
  ConversationFeed,
  staticFeedSource,
} from "@solus-mobile/features/conversation/feed/conversation-feed";
import { useFeedRows } from "@solus-mobile/features/conversation/feed/use-feed";
import type { AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-model";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import { useEffect, useId, useMemo } from "react";
import { useWindowDimensions } from "react-native";

import { FilePreviewModal } from "../../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../../components/ui/NativePresentation";
import { VideoPreviewModal } from "../../../components/ui/VideoPreviewModal";
import { deriveThreadWorkLogSizing } from "../../../lib/layout";
import { useUniwindTheme } from "../../../lib/useUniwindTheme";
import { fileRoutePathSegments } from "../../files/filePath";
import { useReviewCommentColors } from "../../review/ReviewCommentCard";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { ThreadMediaVisibleContext } from "../ThreadMarkdownVideo";
import { useMessageTimeFormatter } from "../useMessageTimeFormatter";
import { useOpenLinkedThread } from "../useOpenLinkedThread";
import { FeedRowScopeProvider, type FeedRowScope } from "./feed-row-scope";
import { FeedRowView } from "./FeedRowView";
import { useMarkdownStyles } from "./markdown-styles";
import type { MessageRowEnvironment } from "./message-environment";
import { useMessageMedia } from "./use-message-link-handlers";
import type { WorkRowEnvironment } from "./work-environment";

interface TranscriptCopy {
  readonly order: readonly string[];
  readonly items: ReadonlyMap<string, TranscriptItem>;
  readonly orderVersion: number;
}

const NO_SUBSCRIPTION = () => () => {};
const READ_ONLY_HORIZONTAL_PADDING = 40;
const noop = () => {};

export function useTranscriptCopyScope(
  hostId: string,
  sessionId: string,
  model: TranscriptCopy | null | undefined,
  revision?: ToolItem,
): FeedRowScope | null {
  const orderVersion = model?.orderVersion;
  const scope = useMemo(() => {
    if (!model) return null;
    const feed = new ConversationFeed(staticFeedSource(sessionId, model));
    return {
      hostId,
      sessionId,
      items: { item: (id: string) => model.items.get(id), subscribeItem: NO_SUBSCRIPTION },
      feed,
      store: null,
    };
  }, [hostId, sessionId, model, orderVersion, revision]);
  useEffect(() => () => scope?.feed.close(), [scope]);
  return scope;
}

export function ReadOnlyFeedRows(props: { readonly scope: FeedRowScope }) {
  const { scope } = props;
  const rows = useFeedRows(scope.feed);
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const presentationSourceId = useId();
  const theme = useUniwindTheme();
  const markdownStyles = useMarkdownStyles();
  const reviewCommentColors = useReviewCommentColors();
  const formatMessageTime = useMessageTimeFormatter();
  const { themeAppearance, appearance } = useAppearancePreferences();
  const { width, fontScale } = useWindowDimensions();
  const contentWidth = Math.max(0, width - READ_ONLY_HORIZONTAL_PADDING);
  const media = useMessageMedia({
    hostId: scope.hostId,
    sessionId: scope.sessionId,
    workspaceRoot: null,
    skills: undefined,
    markdownStyles,
    presentationSourceId,
  });
  const iconSubtleColor = theme["--color-icon-subtle"];
  const userBubbleColor = theme["--color-user-bubble"];
  const screenColor = theme["--color-screen"];
  const { hostId, sessionId } = scope;
  const messageEnv = useMemo<MessageRowEnvironment>(
    () => ({
      iconSubtleColor,
      userBubbleColor,
      markdownStyles,
      reviewCommentColors,
      replyActionSize: { button: 28, icon: 13 },
      contentWidth,
      markdownContentWidth: contentWidth,
      userBubbleMaxWidth: contentWidth * 0.85,
      reviewCommentBubbleWidth: Math.min(Math.max(280, contentWidth * 0.85), contentWidth),
      isDuoColumns: false,
      skills: undefined,
      linkHandlers: media.linkHandlers,
      renderImage: media.renderImage,
      formatMessageTime,
      onPressPreview: media.onPressPreview,
      onPlaybackStart: media.onPlaybackStart,
      onOpenFile: (file) =>
        navigation.navigate("ThreadFile", {
          environmentId: hostId,
          threadId: sessionId,
          path: fileRoutePathSegments(file.hostPath),
        }),
      onOpenSession: (targetSessionId, targetHost = hostId) => openLinkedThread({ environmentId: targetHost, threadId: targetSessionId }),
      onOpenAutomation: null,
      onForkReply: null,
      onEditQueuedPrompt: null,
      onUseArtifactTemplate: null,
    }),
    [
      iconSubtleColor,
      userBubbleColor,
      markdownStyles,
      reviewCommentColors,
      contentWidth,
      media.linkHandlers,
      media.renderImage,
      formatMessageTime,
      media.onPressPreview,
      media.onPlaybackStart,
      navigation,
      openLinkedThread,
      hostId,
      sessionId,
    ],
  );
  const workEnv = useMemo<WorkRowEnvironment>(
    () => ({
      iconSubtleColor,
      screenColor,
      themeAppearance,
      rowSizing: deriveThreadWorkLogSizing({ baseFontSize: appearance.baseFontSize, fontScale }),
      contentWidth,
      markdownContentWidth: contentWidth,
      renderViewedImage: media.renderViewedImage,
      onWillToggleRow: noop,
      onOpenAgentSession: (agent: AgentItem) =>
        navigation.dispatch(StackActions.push("Thread", { environmentId: hostId, threadId: agent.sessionId })),
      onOpenAgentTranscript: (tool: ToolItem, title: string) =>
        navigation.navigate("ProviderAgentTranscript", {
          environmentId: hostId,
          threadId: sessionId,
          toolId: tool.toolId,
          title,
        }),
      agentHostName: () => null,
    }),
    [
      iconSubtleColor,
      screenColor,
      themeAppearance,
      appearance.baseFontSize,
      fontScale,
      contentWidth,
      media.renderViewedImage,
      navigation,
      hostId,
      sessionId,
    ],
  );
  return (
    <PresentationSource identifier={presentationSourceId}>
      <>
        <FeedRowScopeProvider value={scope}>
          <ThreadMediaVisibleContext value>
            {rows.map((row) => (
              <FeedRowView key={row.key} row={row} messageEnv={messageEnv} workEnv={workEnv} />
            ))}
          </ThreadMediaVisibleContext>
        </FeedRowScopeProvider>
        <VideoPreviewModal source={media.preview.video} onRequestClose={media.preview.closeVideo} />
        <FilePreviewModal source={media.preview.file} onRequestClose={media.preview.closeFile} />
      </>
    </PresentationSource>
  );
}

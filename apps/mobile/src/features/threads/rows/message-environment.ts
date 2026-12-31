import type { FeedRowScope } from "./feed-row-scope";
import type { CodexArtifactTemplate } from "@solus-mobile/lib/shared/codexArtifactTemplates";
import type { ColorValue } from "react-native";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal.types";
import type { VideoPreviewSource } from "../../../lib/videoPreviewSource";
import type {
  MarkdownFileContextMenu,
  MarkdownImageRenderer,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText.types";
import type { ReviewCommentColors } from "../../review/ReviewCommentCard";

export interface MessageLinkSource {
  readonly sessionId: string;
  readonly itemId: string;
}

export interface MessageLinkHandlers {
  readonly onLinkPress: (href: string, source?: MessageLinkSource) => void;
  readonly fileContextMenu: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction: (
    href: string,
    actionId: string,
    source?: MessageLinkSource,
  ) => void;
  readonly onImagePress?: (
    href: string,
    withGallery?: (source: FilePreviewSource) => FilePreviewSource,
  ) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly sessionLinkLabel?: (href: string) => string;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
}

export interface MessageMarkdownStyles {
  readonly user: { readonly nativeTextStyle: NativeMarkdownTextStyle };
  readonly assistant: { readonly nativeTextStyle: NativeMarkdownTextStyle };
}

export interface MessageFile {
  readonly hostPath: string;
  readonly name: string;
  readonly mimeType: string | undefined;
}

export interface MessageForkPoint {
  readonly itemId: string;
  readonly sourceSessionId: string;
  readonly forkPointId: string;
}

export type MessagePreviewSource = FilePreviewSource | VideoPreviewSource;

export interface MessageRowEnvironment {
  readonly iconSubtleColor: ColorValue;
  readonly userBubbleColor: ColorValue;
  readonly markdownStyles: MessageMarkdownStyles;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly replyActionSize: { readonly button: number; readonly icon: number };
  readonly contentWidth: number;
  readonly markdownContentWidth: number;
  readonly userBubbleMaxWidth: number;
  readonly reviewCommentBubbleWidth: number;
  readonly isDuoColumns: boolean;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly linkHandlers: MessageLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly formatMessageTime: (input: string) => string;
  readonly onPressPreview: (source: MessagePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly onOpenFile: (file: MessageFile) => void;
  readonly onOpenSession: ((sessionId: string, hostId?: string) => void) | null;
  readonly onOpenAutomation: ((automationId: string) => void) | null;
  readonly onForkReply: ((point: MessageForkPoint) => Promise<void>) | null;
  readonly onEditQueuedPrompt: ((queueId: string) => void) | null;
  readonly onUseArtifactTemplate: ((template: CodexArtifactTemplate) => void) | null;
}

export function messageTimeLabel(env: MessageRowEnvironment, timestamp: number | undefined): string {
  return timestamp && timestamp > 0 ? env.formatMessageTime(new Date(timestamp).toISOString()) : "";
}

const FRESH_MESSAGE_WINDOW_MS = 3_000;

export function isFreshMessage(timestamp: number | undefined, scope: FeedRowScope): boolean {
  if (!timestamp || !scope.store || !scope.openedAt) return false;
  const age = Date.now() - timestamp;
  return timestamp > scope.openedAt && timestamp > scope.store.liveSince && age >= 0 && age < FRESH_MESSAGE_WINDOW_MS;
}

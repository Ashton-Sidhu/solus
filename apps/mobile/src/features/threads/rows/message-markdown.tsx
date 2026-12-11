import type { ReplyHtmlLayout } from "@solus/contracts/session-history";
import type { CodexArtifactTemplate } from "@solus-mobile/lib/shared/codexArtifactTemplates";
import { codexArtifactTemplatePresentationLabel } from "@solus-mobile/lib/shared/codexArtifactTemplatesCopy";
import { splitCodexArtifactTemplateMarkdown } from "@solus-mobile/lib/shared/codexMarkdownDirectives";
import { textDirection } from "@solus-mobile/lib/shared/textDirection";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { memo, useMemo, useState, type ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useFilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import { splitMarkdownDetails } from "../../../lib/markdownDetails";
import { markdownReferenceDefinitions } from "../../../lib/markdownDocument";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import type {
  MarkdownImageRenderer,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "../../../native/SelectableMarkdownText.types";
import { AssistantReplyMarkdown } from "../AssistantReplyMarkdown";
import { ReviewCommentCard, type ReviewCommentColors } from "../../review/ReviewCommentCard";
import { parseReviewCommentMessageSegments } from "../../review/reviewCommentSelection";
import { ThreadDisclosureChevron } from "../thread-work-log";
import type { MessageLinkHandlers, MessageLinkSource } from "./message-environment";

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "chart.bar.xaxis",
  spreadsheet: "chart.bar.xaxis",
  site: "safari",
  "google-docs": "doc.text",
  "google-slides": "chart.bar.xaxis",
  "google-sheets": "chart.bar.xaxis",
  image: "camera",
  email: "text.bubble",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse: ((template: CodexArtifactTemplate) => void) | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { template, onUse } = props;
  const direction = textDirection(template.displayName);
  return (
    <View
      className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3"
      style={direction ? { direction } : undefined}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
          {template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(template.artifactKind, messages)}
        </Text>
      </View>
      {onUse ? (
        <Button
          label={gt("Use template")}
          tone="secondary"
          accessibilityLabel={gt("Use {name} template", { name: template.displayName })}
          onPress={() => onUse(template)}
        />
      ) : null}
    </View>
  );
}

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly isInitiallyOpen: boolean;
  readonly iconColor: ColorValue;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.isInitiallyOpen);
  return (
    <View className="my-2 border-y border-border">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-10 flex-row items-center gap-2 py-2"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={props.iconColor}
        />
        <Text className="min-w-0 shrink font-t3-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? <View className="pb-3 pl-5">{props.children}</View> : null}
    </View>
  );
}

type TextLinkHandlers = Omit<MessageLinkHandlers, "onLinkPress" | "onFileContextMenuAction" | "onImagePress"> & {
  readonly onLinkPress: (href: string) => void;
  readonly onFileContextMenuAction: (href: string, actionId: string) => void;
  readonly onImagePress?: (href: string) => void;
};

interface ReplyBlocksProps {
  readonly markdown: string;
  readonly isStreaming: boolean;
  readonly replyLayout: ReplyHtmlLayout[] | undefined;
  readonly frameWidth: number;
  readonly definitions: ReadonlyArray<string> | undefined;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly iconColor: ColorValue;
  readonly linkHandlers: TextLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly onQuote: ((text: string) => void) | null;
  readonly onUseArtifactTemplate: ((template: CodexArtifactTemplate) => void) | null;
}

function ReplyBlocks(props: ReplyBlocksProps) {
  const m = useMessages();
  const { onQuote } = props;
  const { blocks, definitions } = useMemo(() => {
    const blocks = splitMarkdownDetails(props.markdown, m).map((block) =>
      block.kind === "details"
        ? block
        : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
    );
    const [first] = blocks;
    const isWhole =
      blocks.length === 1 && first?.kind === "markdown" && first.segments.length === 1;
    return {
      blocks,
      definitions:
        props.definitions ?? (isWhole ? [] : markdownReferenceDefinitions(props.markdown)),
    };
  }, [m, props.markdown, props.definitions]);
  return blocks.map((block, blockIndex) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          isInitiallyOpen={block.open}
          iconColor={props.iconColor}
        >
          <ReplyBlocks
            {...props}
            markdown={block.body}
            replyLayout={undefined}
            definitions={definitions}
          />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment, segmentIndex) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      const isWholeReply = segment.markdown === props.markdown;
      return (
        <AssistantReplyMarkdown
          key={`markdown:${offset}`}
          markdown={segment.markdown}
          streaming={
            props.isStreaming &&
            blockIndex === blocks.length - 1 &&
            segmentIndex === block.segments.length - 1
          }
          replyLayout={isWholeReply ? props.replyLayout : undefined}
          layoutOffsetsValid={isWholeReply}
          frameWidth={props.frameWidth}
          definitions={definitions}
          renderHtml
          {...(props.skills && { skills: props.skills })}
          textStyle={props.textStyle}
          {...(onQuote && { onCiteText: onQuote })}
          {...props.linkHandlers}
          renderImage={props.renderImage}
        />
      );
    });
  });
}

export const ReplyMarkdown = memo(function ReplyMarkdown(props: {
  readonly markdown: string;
  readonly isStreaming: boolean;
  readonly replyLayout: ReplyHtmlLayout[] | undefined;
  readonly frameWidth: number;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly iconColor: ColorValue;
  readonly linkHandlers: MessageLinkHandlers;
  readonly linkSource: MessageLinkSource;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly onQuote: ((text: string) => void) | null;
  readonly onUseArtifactTemplate: ((template: CodexArtifactTemplate) => void) | null;
}) {
  const withGallery = useFilePreviewGallery();
  const { linkHandlers, linkSource } = props;
  const { onImagePress, onLinkPress, onFileContextMenuAction, ...sharedHandlers } = linkHandlers;
  const textLinkHandlers: TextLinkHandlers = {
    ...sharedHandlers,
    ...(onImagePress && { onImagePress: (href: string) => onImagePress(href, withGallery) }),
    onLinkPress: (href) => onLinkPress(href, linkSource),
    onFileContextMenuAction: (href, actionId) =>
      onFileContextMenuAction(href, actionId, linkSource),
  };
  return (
    <ReplyBlocks
      markdown={props.markdown}
      isStreaming={props.isStreaming}
      replyLayout={props.replyLayout}
      frameWidth={props.frameWidth}
      definitions={undefined}
      textStyle={props.textStyle}
      iconColor={props.iconColor}
      linkHandlers={textLinkHandlers}
      renderImage={props.renderImage}
      skills={props.skills}
      onQuote={props.onQuote}
      onUseArtifactTemplate={props.onUseArtifactTemplate}
    />
  );
});

export function PromptMarkdown(props: {
  readonly text: string;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly linkHandlers: MessageLinkHandlers;
  readonly linkSource: MessageLinkSource;
  readonly renderImage: MarkdownImageRenderer;
}) {
  const messages = useMessages();
  const { linkHandlers, linkSource } = props;
  const { onImagePress, onLinkPress, onFileContextMenuAction, ...sharedHandlers } = linkHandlers;
  const textLinkHandlers: TextLinkHandlers = {
    ...sharedHandlers,
    ...(onImagePress && { onImagePress: (href: string) => onImagePress(href) }),
    onLinkPress: (href) => onLinkPress(href, linkSource),
    onFileContextMenuAction: (href, actionId) =>
      onFileContextMenuAction(href, actionId, linkSource),
  };
  const renderText = (text: string, key: string) => (
    <SelectableMarkdownText
      key={key}
      markdown={text}
      {...(props.skills && { skills: props.skills })}
      textStyle={props.textStyle}
      preserveSoftBreaks
      {...textLinkHandlers}
      renderImage={props.renderImage}
    />
  );
  const segments = parseReviewCommentMessageSegments(props.text, messages);
  if (!segments.some((segment) => segment.kind === "review-comment")) {
    return renderText(props.text, "text");
  }
  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }
        const text = segment.text.trim();
        return text.length === 0 ? null : renderText(text, segment.id);
      })}
    </View>
  );
}

import { UNMEASURED_REPLY_HEIGHT, type ReplyHtmlLayout } from "@solus/contracts/session-history";
import { htmlRenderFrameHeight } from "@solus-mobile/lib/shared/htmlRender";
import { useMemo } from "react";
import { View } from "react-native";
import { resolveArtifactTitle } from "@solus/contracts/work-preview";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { InlineHtmlRender, InlinePreviewFrame } from "./HtmlRenderWebView";
import { replySegments } from "@solus/document-model/reply-html-layout";
import { renderCodexInlineDirectivesAsMarkdown } from "@solus-mobile/lib/shared/codexMarkdownDirectives";
import { markdownReferenceDefinitions, withReferenceDefinitions } from "../../lib/markdownDocument";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type { SelectableMarkdownTextProps } from "../../native/SelectableMarkdownText.types";
import InlineReviewGuide from "./InlineReviewGuide";

function hasUnclosedTrailingFence(markdown: string): boolean {
  let openMarker: { char: string; length: number } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (openMarker === null) {
      const open = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
      if (open) {
        const marker = open[1]!;
        if (marker[0] !== "`" || !line.slice(open[0].length).includes("`")) {
          openMarker = { char: marker[0]!, length: marker.length };
        }
      }
      continue;
    }
    const close = new RegExp(`^[ ]{0,3}${openMarker.char}{${openMarker.length},}[ \\t]*$`);
    if (close.test(line)) openMarker = null;
  }
  return openMarker !== null;
}

export function AssistantReplyMarkdown({
  markdown,
  definitions,
  renderHtml,
  streaming,
  replyLayout,
  layoutOffsetsValid = true,
  frameWidth,
  ...textProps
}: SelectableMarkdownTextProps & {
  readonly streaming?: boolean | undefined;
  readonly replyLayout?: ReplyHtmlLayout[] | undefined;
  readonly layoutOffsetsValid?: boolean | undefined;
  readonly frameWidth?: number | undefined;
  readonly definitions: ReadonlyArray<string>;
  readonly renderHtml?: boolean | undefined;
}) {
  const segments = useMemo(
    () => (renderHtml ? replySegments(markdown, layoutOffsetsValid ? replyLayout : undefined) : []),
    [markdown, renderHtml, replyLayout, layoutOffsetsValid],
  );
  const references = useMemo(
    () =>
      segments.length > 1 && !definitions.length
        ? markdownReferenceDefinitions(markdown)
        : definitions,
    [markdown, definitions, segments.length],
  );
  const unclosedTrailing = useMemo(
    () => (streaming && renderHtml ? hasUnclosedTrailingFence(markdown) : false),
    [streaming, renderHtml, markdown],
  );
  const renderText = (text: string, key: string) => (
    <SelectableMarkdownText
      key={key}
      {...textProps}
      markdown={renderCodexInlineDirectivesAsMarkdown(withReferenceDefinitions(text, references))}
    />
  );
  if (!renderHtml) return renderText(markdown, "md:0");
  let htmlOrdinal = 0;
  return segments.map((segment, index) => {
    if (segment.kind === "guide") {
      return <InlineReviewGuide key={segment.key} draft={segment.guide} />;
    }
    if (segment.kind === "html") {
      const matchedLayout = segment.layout ?? (!layoutOffsetsValid ? replyLayout?.[htmlOrdinal] : undefined);
      htmlOrdinal += 1;
      const title = matchedLayout?.title ?? resolveArtifactTitle(undefined, segment.html);
      if (unclosedTrailing && index === segments.length - 1) {
        return (
          <InlinePreviewFrame key={segment.key} title={title} expandedContent={() => null}>
            <View
              style={{ height: UNMEASURED_REPLY_HEIGHT }}
              className="items-center justify-center"
            >
              <AppActivityIndicator />
            </View>
          </InlinePreviewFrame>
        );
      }
      const hasHostMeasuredHeight =
        matchedLayout !== undefined &&
        frameWidth !== undefined &&
        matchedLayout.height !== UNMEASURED_REPLY_HEIGHT;
      const heightCacheKey = `${Math.round(frameWidth ?? 0)}:${segment.html.length}:${segment.html.slice(0, 128)}`;
      return (
        <InlineHtmlRender
          key={segment.key}
          html={segment.html}
          title={title}
          height={hasHostMeasuredHeight ? htmlRenderFrameHeight(matchedLayout, frameWidth) : undefined}
          initialHeight={
            matchedLayout && frameWidth
              ? htmlRenderFrameHeight(matchedLayout, frameWidth)
              : UNMEASURED_REPLY_HEIGHT
          }
          heightCacheKey={heightCacheKey}
          reportTarget={segment.layout ? { attachmentId: segment.layout.attachmentId } : undefined}
          storedHeights={segment.layout?.heights}
        />
      );
    }
    return renderText(segment.text, segment.key);
  });
}

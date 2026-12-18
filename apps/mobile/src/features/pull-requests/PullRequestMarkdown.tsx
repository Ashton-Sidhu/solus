import {
  githubRepositoryUrl,
  resolveGithubMediaUrl,
} from "@solus-mobile/lib/source-control/github-links";
import {
  splitPullRequestBody,
  type PullRequestBodySegment,
} from "@solus-mobile/lib/source-control/pull-request-markdown";
import { markdownTaskMarkerOffset } from "@solus-mobile/lib/shared/markdownTaskList";
import { videoMimeType } from "@solus-mobile/lib/shared/video";
import type { ReactNode } from "react";
import { View } from "react-native";
import type { PullRequestParams } from "./pullRequestRef";
import {
  PullRequestMedia,
  PullRequestMediaContext,
  usePullRequestMediaUrl,
} from "./PullRequestMedia";
import { createContext, useContext, useMemo, useState } from "react";
import { pullRequestImageSets } from "./pullRequestImageSets";
import { nativePullRequestMarkdown } from "./pullRequestAutolinks";

import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { markdownImageSources } from "../../lib/markdownImageSources";
import { markdownReferenceDefinitions } from "../../lib/markdownDocument";
import { FilePreviewGallery, useFilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import { pullRequestImageSource, type PullRequestMediaLocation } from "./pullRequestMediaSource";
import {
  FilePreviewModal,
  type FilePreviewSource,
  type FilePreviewItem,
} from "../../components/ui/FilePreviewModal";
import { ThreadMarkdownImageView } from "../threads/ThreadMarkdownImage";
import type { MarkdownImageRenderer } from "../../native/SelectableMarkdownText";
import type { SelectableMarkdownTextProps } from "../../native/SelectableMarkdownText.types";

type MarkdownRepository = {
  readonly repositoryUrl: string | null;
  readonly github: boolean;
  readonly url: string | null;
};

const NO_REPOSITORY: MarkdownRepository = { repositoryUrl: null, github: false, url: null };
const RepositoryContext = createContext<MarkdownRepository>(NO_REPOSITORY);

const SEGMENT_CACHE_LIMIT = 200;
const segmentCache = new Map<string, ReadonlyArray<PullRequestBodySegment>>();

function bodySegments(markdown: string): ReadonlyArray<PullRequestBodySegment> {
  const cached = segmentCache.get(markdown);
  if (cached) return cached;
  const segments = splitPullRequestBody(markdown, markdownReferenceDefinitions);
  if (segmentCache.size >= SEGMENT_CACHE_LIMIT) segmentCache.delete(segmentCache.keys().next().value!);
  segmentCache.set(markdown, segments);
  return segments;
}

export function PullRequestMarkdownRepository(props: {
  readonly changeRequest: { readonly provider?: string; readonly url: string } | null | undefined;
  readonly params: PullRequestParams;
  readonly children: ReactNode;
}) {
  const url = props.changeRequest?.url ?? null;
  const github = url !== null && (props.changeRequest?.provider ?? "github") === "github";
  const repository = useMemo(
    () => ({ url, github, repositoryUrl: github && url ? githubRepositoryUrl(url) : null }),
    [url, github],
  );
  const { environmentId: hostId, projectId: projectPath } = props.params;
  const repositoryName = props.params.repository;
  const media = useMemo<PullRequestMediaLocation>(
    () => ({ hostId, projectPath, repository: repositoryName }),
    [hostId, projectPath, repositoryName],
  );
  return (
    <RepositoryContext value={repository}>
      <PullRequestMediaContext value={media}>{props.children}</PullRequestMediaContext>
    </RepositoryContext>
  );
}

function MarkdownImage(props: {
  readonly href: string;
  readonly alt: string | null;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const media = usePullRequestMediaUrl(props.href);
  const context = useContext(PullRequestMediaContext);
  const withGallery = useFilePreviewGallery();
  return (
    <ThreadMarkdownImageView
      uri={media.uri}
      sourceKey={props.href}
      cacheKey={media.cacheKey}
      unavailable={media.unavailable || !/^https?:\/\//i.test(props.href)}
      alt={props.alt}
      onPressPreview={(source) =>
        props.onPreview(
          withGallery({
            ...pullRequestImageSource(props.href, context),
            name: source.name,
            sourceIdentifier: source.sourceIdentifier,
          }),
        )
      }
    />
  );
}

export function PullRequestMarkdown(props: {
  readonly markdown: string;
  readonly imageGroupMarkdown?: string;
  readonly lineBreaks?: boolean;
  readonly onTaskListChange?: (input: {
    readonly markerOffset: number;
    readonly checked: boolean;
  }) => boolean;
}) {
  const mediaContext = useContext(PullRequestMediaContext);
  const changeRequestUrl = useContext(RepositoryContext).url;
  const segments = bodySegments(props.markdown);
  const [undoneTicks, setUndoneTicks] = useState(0);
  const imageMarkdown = props.imageGroupMarkdown ?? props.markdown;
  const gallery = useMemo<FilePreviewItem[]>(
    () =>
      markdownImageSources(imageMarkdown)
        .map((href) => (changeRequestUrl ? resolveGithubMediaUrl(href, changeRequestUrl) : href))
        .filter(
          (uri) =>
            /^https?:\/\//i.test(uri) &&
            videoMimeType({ name: uri.split(/[?#]/)[0] ?? uri, mimeType: "" }) === null,
        )
        .map((uri) => pullRequestImageSource(uri, mediaContext)),
    [imageMarkdown, changeRequestUrl, mediaContext],
  );
  const segmentProps = {
    gallery,
    lineBreaks: props.lineBreaks,
    undoneTicks,
    onTaskListChange: props.onTaskListChange,
    onTaskListUndone: () => setUndoneTicks((count) => count + 1),
  };
  return (
    <View style={{ gap: 12 }}>
      {segments.map((segment) => (
        <PullRequestBodySegmentView key={segment.id} segment={segment} {...segmentProps} />
      ))}
    </View>
  );
}

function PullRequestBodySegmentView(props: {
  readonly segment: PullRequestBodySegment;
  readonly gallery: FilePreviewItem[];
  readonly lineBreaks: boolean | undefined;
  readonly undoneTicks: number;
  readonly onTaskListChange:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => boolean)
    | undefined;
  readonly onTaskListUndone: () => void;
}) {
  const { segment, onTaskListChange } = props;
  const repository = useContext(RepositoryContext);
  if (segment.kind === "markdown") {
    const prose = nativePullRequestMarkdown(
      segment.text,
      repository.repositoryUrl,
      repository.github,
    );
    return (
      <PullRequestMarkdownContent
        key={props.undoneTicks}
        markdown={prose.markdown}
        gallery={props.gallery}
        lineBreaks={props.lineBreaks}
        onTaskListItemPress={
          onTaskListChange
            ? (event) => {
                const offset = markdownTaskMarkerOffset(
                  prose.markdown,
                  event.index,
                  event.text,
                  event.checked,
                );
                const kept =
                  offset !== null &&
                  onTaskListChange({
                    markerOffset: segment.sourceOffset + prose.sourceOffset(offset),
                    checked: event.checked,
                  });
                if (!kept) props.onTaskListUndone();
              }
            : undefined
        }
      />
    );
  }
  if (segment.kind === "attachment") {
    return <PullRequestMedia url={segment.url} kind={segment.media} />;
  }
  return (
    <View style={{ gap: 12 }}>
      {segment.rows.map((cells, rowIndex) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows have no identity besides position
        <View key={rowIndex} style={{ flexDirection: "row", gap: 12 }}>
          {cells.map((cell, cellIndex) => (
            // oxlint-disable-next-line react/no-array-index-key -- cells have no identity besides position
            <View key={cellIndex} style={{ flex: 1, minWidth: 0, gap: 12 }}>
              {cell.segments.map((cellSegment) => (
                <PullRequestBodySegmentView key={cellSegment.id} {...props} segment={cellSegment} />
              ))}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function PullRequestMarkdownContent(props: {
  readonly markdown: string;
  readonly gallery: FilePreviewItem[];
  readonly lineBreaks: boolean | undefined;
  readonly onTaskListItemPress?: SelectableMarkdownTextProps["onTaskListItemPress"];
}) {
  const repository = useContext(RepositoryContext);
  const mediaContext = useContext(PullRequestMediaContext);
  const changeRequestUrl = repository.url;
  const resolveMediaUrl = (href: string) =>
    changeRequestUrl ? resolveGithubMediaUrl(href, changeRequestUrl) : href;
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    void openPullRequest(href);
  };
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const renderImage: MarkdownImageRenderer = (image) => (
    <MarkdownImage href={resolveMediaUrl(image.href)} alt={image.alt} onPreview={setPreview} />
  );
  const styles = useMarkdownPreviewStyles();
  const blocks = useMemo(() => pullRequestImageSets(props.markdown), [props.markdown]);
  return (
    <FilePreviewGallery value={props.gallery}>
      {blocks.map((block) =>
        block.kind === "markdown" ? (
          <SelectableMarkdownText
            key={block.offset}
            markdown={block.markdown}
            preserveSoftBreaks={props.lineBreaks ?? repository.github}
            textStyle={styles.nativeTextStyle}
            onLinkPress={openLink}
            renderImage={renderImage}
            onImagePress={(href) =>
              setPreview(pullRequestImageSource(resolveMediaUrl(href), mediaContext))
            }
            onTaskListItemPress={props.onTaskListItemPress}
          />
        ) : (
          <View
            key={block.offset}
            style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 12, marginHorizontal: -5 }}
          >
            {block.images.map((image) => (
              <View
                key={image.position?.start.offset}
                style={{ width: "50%", paddingHorizontal: 5 }}
              >
                <MarkdownImage
                  href={resolveMediaUrl(image.url)}
                  alt={image.alt || image.title || null}
                  onPreview={setPreview}
                />
              </View>
            ))}
          </View>
        ),
      )}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </FilePreviewGallery>
  );
}

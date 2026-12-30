import { changedFileIndex, linkedChange } from "@solus/client-core/linked-change";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { parseSessionHref, sessionReferenceHref } from "@solus/contracts/session-link";
import { workspaceRelativeImagePath } from "@solus/client-core/viewed-workspace-image";
import { classifyMarkdownImageSource } from "@solus-mobile/lib/shared/markdownLinks";
import {
  findAgentDirectoryMatch,
  needsWorkspaceBasenameLookup,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@solus-mobile/lib/client/workspaceBasenameLookup";
import { resolveMediaSource } from "@solus-mobile/lib/client/mediaSource";
import { parseThreadLinkHref } from "@solus-mobile/lib/shared/threadLinks";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { AppText as Text } from "../../../components/ui/AppText";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import type { VideoPreviewSource } from "../../../components/ui/VideoPreviewModal";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../../lib/enrichedLinkPresentation";
import { isPdfFile } from "../../../lib/filePreview";
import { solus } from "../../../runtime";
import { agentWorkingDirectoriesOf, resolveSessionLink, sessionLinkTitle } from "./message-link-sessions";
import { normalizeNativeMarkdownUrl, resolveMarkdownLinkPresentation } from "../../../lib/markdownLinks";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../../lib/markdownMedia";
import { INLINE_SVG_DATA_URL } from "../../../lib/svgDataUrl";
import type { SelectableMarkdownSkill, MarkdownImageRenderer } from "../../../native/SelectableMarkdownText";
import { enrichedThreadLinkCustomization } from "../../../native/useEnrichedLinkVariants";
import { useMarkdownImageSource } from "../../../native/useMarkdownImageSource";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { loopbackUrlForDevice } from "../../browser/browserTabs";
import { useOpenLocalPreview } from "../../browser/useOpenLocalPreview";
import {
  fileRoutePathSegments,
  isAbsolutePath,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../../files/filePath";
import { fileChipClipboardPath, fileChipMenu, resolveFileChipTarget } from "../fileChipMenu";
import { ThreadInlineFilePreview } from "../ThreadInlineFilePreview";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "../ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../ThreadMarkdownVideo";
import { useFileChipShare } from "../useFileChipShare";
import { useOpenThreadLink } from "../useOpenThreadLink";
import type {
  MessageLinkHandlers,
  MessageLinkSource,
  MessageMarkdownStyles,
  MessagePreviewSource,
} from "./message-environment";

export interface MessagePreview {
  readonly file: FilePreviewSource | null;
  readonly video: VideoPreviewSource | null;
  readonly closeFile: () => void;
  readonly closeVideo: () => void;
}

export interface MessageMedia {
  readonly linkHandlers: MessageLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly renderViewedImage: (path: string) => ReactNode;
  readonly onPressPreview: (source: MessagePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly preview: MessagePreview;
}

interface Preview {
  readonly scope: string;
  readonly file: FilePreviewSource | null;
  readonly video: VideoPreviewSource | null;
}

export function useMessageMedia(input: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly workspaceRoot: string | null;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly markdownStyles: MessageMarkdownStyles;
  readonly presentationSourceId: string;
}): MessageMedia {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = input.hostId;
  const threadId = input.sessionId;
  const { workspaceRoot, skills } = input;
  const summary = useHostQuery(
    solus.review.summaries,
    workspaceRoot ? solus.review.summaries.key(environmentId, { sessionId: threadId }) : null,
  );
  const changes = useMemo(
    () => changedFileIndex(workspaceRoot ?? "", summary.data?.files.map((file) => file.path) ?? []),
    [workspaceRoot, summary.data],
  );
  const changedPath = (path: string | undefined) =>
    path && workspaceRoot ? linkedChange(workspaceRoot, path, changes) : undefined;
  const openThreadLink = useOpenThreadLink(environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const openPullRequest = useOpenPullRequest();
  const shareFileChip = useFileChipShare(environmentId, threadId, input.presentationSourceId);
  const resolveImageSource = useMarkdownImageSource({ environmentId, threadId, workspaceRoot });
  const linkRequest = useRef<AbortController | null>(null);
  const scope = JSON.stringify([input.hostId, input.sessionId]);
  const [preview, setPreview] = useState<Preview | null>(null);
  if (preview !== null && preview.scope !== scope) setPreview(null);
  useFocusEffect(useCallback(() => () => linkRequest.current?.abort(), []));
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A scope change aborts the pending link lookup opened from the old scope.
  useLayoutEffect(() => () => linkRequest.current?.abort(), [scope]);

  const deviceLoopbackUrl = loopbackUrlForDevice;
  const openPreview = (
    previewScope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === previewScope ? current : null;
      return {
        scope: previewScope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const openSkillInstructions = (path: string) => {
    void Haptics.selectionAsync();
    navigation.navigate("ThreadFile", {
      environmentId: input.hostId,
      threadId: input.sessionId,
      path: fileRoutePathSegments(path),
    });
  };
  const pathKindOf = async (path: string): Promise<"file" | "directory" | null> => {
    const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    if (separator < 0) return null;
    const name = path.slice(separator + 1);
    const entries = await solus.files.listings
      .fetch(solus.files.listingKey(input.hostId, path.slice(0, separator) || path.slice(0, 1), ""))
      .catch(() => []);
    const entry = entries.find((candidate) => candidate.name === name);
    return entry === undefined ? null : entry.isDir ? "directory" : "file";
  };
  const resolveLinkedThread = (href: string) => {
    const link = parseThreadLinkHref(href);
    return link ? resolveSessionLink(link, input.hostId, solus.threads) : null;
  };
  const findFileLinkTarget = async (
    linkPath: string,
    path: string,
    signal: AbortSignal,
    source: MessageLinkSource | undefined,
  ): Promise<string> => {
    const relativePath = resolveWorkspaceRelativeFilePath(workspaceRoot, path);
    if (
      !workspaceRoot ||
      !relativePath ||
      /[\\/]$/.test(linkPath) ||
      workspaceLinkLookupQuery(linkPath, workspaceRoot) === null ||
      !solus.connections.may(input.hostId, "host.files.read")
    ) {
      return relativePath ?? path;
    }
    const basenameLookup = needsWorkspaceBasenameLookup(relativePath);
    const originalPath = resolveWorkspaceFilePath(workspaceRoot, relativePath);
    const searchRoot = (root: string) =>
      solus.files.search
        .fetch(
          solus.files.search.key(input.hostId, {
            roots: [root],
            query: workspaceLinkLookupQuery(relativePath, root) ?? relativePath,
            limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          }),
        )
        .then(
          (matches) => ({
            root,
            entries: matches.map((match) => ({
              path: match.display,
              kind: match.isDir ? ("directory" as const) : ("file" as const),
            })),
          }),
          () => ({ root, entries: [] }),
        );
    const lookup = async () => {
      const own = await searchRoot(workspaceRoot);
      let match = pickWorkspaceLinkMatch(relativePath, workspaceRoot, own.entries);
      const otherProject = match === null;
      if (otherProject) {
        const threadRecord = solus.threads.thread(input.hostId, input.sessionId)?.record;
        const threadProjectRoot = threadRecord && (threadRecord.projectRoot || threadRecord.projectPath);
        const otherRoots = solus.threads
          .folders()
          .flatMap(({ hostId, folder }) =>
            hostId === input.hostId &&
            folder.path !== threadProjectRoot &&
            folder.path !== workspaceRoot
              ? [folder.path]
              : [],
          );
        if (otherRoots.length > 0) {
          const projectSearches = await Promise.all(otherRoots.map(searchRoot));
          match = pickProjectLinkMatch(relativePath, [own, ...projectSearches]);
        }
      }
      if (match === null && source !== undefined && !signal.aborted) {
        const agentRoots = agentWorkingDirectoriesOf(
          solus.openConversation(input.hostId, input.sessionId)?.controller.model ?? null,
          source,
        ).filter((root) => root !== workspaceRoot);
        const agentPaths = agentRoots.map((root) => resolveWorkspaceFilePath(root, relativePath));
        if (agentPaths.length === 0) return relativePath;
        const [original, ...found] = await Promise.all(
          [originalPath, ...agentPaths].map(pathKindOf),
        );
        if (original !== null) return relativePath;
        const index = found.indexOf("file");
        const literal = agentPaths[index];
        if (literal !== undefined || !basenameLookup) return literal ?? relativePath;
        return (await findAgentDirectoryMatch(relativePath, agentRoots, searchRoot)) ?? relativePath;
      }
      if (!match || match === relativePath || signal.aborted) return relativePath;
      const kind = await pathKindOf(originalPath);
      return (basenameLookup && !otherProject ? kind !== "directory" : kind === null)
        ? match
        : relativePath;
    };
    return lookup().catch(() => relativePath);
  };
  const onLinkPress = (
    href: string,
    imageEmbed = false,
    source?: MessageLinkSource,
    withGallery?: (preview: FilePreviewSource) => FilePreviewSource,
  ) => {
    linkRequest.current?.abort();
    const request = new AbortController();
    linkRequest.current = request;
    const skill = enrichedSkillReference(href, skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (instructionsPath) openSkillInstructions(instructionsPath);
      return;
    }
    const deviceUrl = deviceLoopbackUrl(href);
    if (deviceUrl) {
      openLocalPreview({ environmentId: input.hostId, threadId: input.sessionId }, deviceUrl);
      return;
    }
    if (parseThreadLinkHref(href)) {
      const target = resolveLinkedThread(href);
      if (target) openThreadLink(target);
      return;
    }
    const media = resolveMarkdownMediaPreview(href, {
      environmentId,
      threadId,
      workspaceRoot,
      imageEmbed,
    });
    if (media && media.kind !== "file") {
      void Haptics.selectionAsync();
      const previewScope = scope;
      const openMediaPreview = () => {
        if (request.signal.aborted) return;
        openPreview(
          previewScope,
          media.kind === "video"
            ? { video: media.source }
            : { file: withGallery ? withGallery(media.source) : media.source },
        );
      };
      const resource = "resource" in media.source ? media.source.resource : null;
      const mediaPath = resource && "path" in resource ? resource.path : null;
      if (typeof mediaPath === "string" && solus.connections.may(input.hostId, "host.files.read")) {
        void pathKindOf(mediaPath).then((kind) => {
          if (request.signal.aborted) return;
          if (kind === "directory") {
            navigation.navigate("ThreadFile", {
              environmentId: input.hostId,
              threadId: input.sessionId,
              path: fileRoutePathSegments(mediaPath),
            });
          } else openMediaPreview();
        });
      } else openMediaPreview();
      return;
    }
    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(workspaceRoot, presentation.path);
      if (path === null) return;
      void findFileLinkTarget(presentation.path, path, request.signal, source).then((target) => {
        if (request.signal.aborted) return;
        void Haptics.selectionAsync();
        navigation.navigate("ThreadFile", {
          environmentId: input.hostId,
          threadId: input.sessionId,
          path: fileRoutePathSegments(target),
          ...(presentation.line ? { line: String(presentation.line) } : {}),
        });
      });
      return;
    }
    if (presentation.href) {
      if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
        openPreview(scope, { file: { kind: "pdf", uri: presentation.href, name: "Document.pdf" } });
        return;
      }
      void openPullRequest(presentation.href);
    }
  };
  const fileContextMenu: MessageLinkHandlers["fileContextMenu"] = (href) => {
    const skill = enrichedSkillReference(href, skills);
    if (skill) {
      return {
        title: skill.displayName?.trim() || skill.name,
        actions: [
          {
            id: "open-skill",
            title: gt("View instructions"),
            disabled: !enrichedSkillInstructionsPath(skill),
          },
          { id: "copy-skill", title: gt("Copy skill") },
        ],
      };
    }
    const thread = resolveLinkedThread(href);
    if (thread) {
      return {
        title: sessionLinkTitle(thread, solus.threads) ?? gt("Thread"),
        actions: [
          { id: "open-thread", title: gt("Open thread") },
          { id: "copy-thread-link", title: gt("Copy link") },
        ],
      };
    }
    if (deviceLoopbackUrl(href)) {
      return {
        title: href,
        actions: [
          { id: "open-on-device", title: gt("Open on this device") },
          { id: "copy-link", title: gt("Copy link") },
        ],
      };
    }
    const target = resolveFileChipTarget(href, workspaceRoot);
    return target ? fileChipMenu({ ...target, changedPath: changedPath(target.fullPath ?? target.relativePath) }) : undefined;
  };
  const onFileContextMenuAction: MessageLinkHandlers["onFileContextMenuAction"] = (
    href,
    actionId,
    source,
  ) => {
    const skill = enrichedSkillReference(href, skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (actionId === "open-skill" && instructionsPath) openSkillInstructions(instructionsPath);
      else if (actionId === "copy-skill") copyTextWithHaptic(`$${skill.name}`);
      return;
    }
    const thread = resolveLinkedThread(href);
    if (thread) {
      if (actionId === "open-thread") onLinkPress(href);
      else if (actionId === "copy-thread-link") {
        const link = parseSessionHref(href);
        if (link)
          copyTextWithHaptic(
            sessionReferenceHref({
              ...link,
              sessionId: thread.threadId,
              serverId: thread.environmentId,
              title: "",
              cwd: link.cwd ?? "",
            }),
          );
      }
      return;
    }
    const deviceUrl = deviceLoopbackUrl(href);
    if (deviceUrl) {
      if (actionId === "open-on-device") {
        linkRequest.current?.abort();
        openLocalPreview({ environmentId: input.hostId, threadId: input.sessionId }, deviceUrl);
      } else if (actionId === "copy-link") copyTextWithHaptic(href);
      return;
    }
    const target = resolveFileChipTarget(href, workspaceRoot);
    if (!target) return;
    switch (actionId) {
      case "copy-full-path":
      case "copy-relative-path": {
        const presentation = resolveMarkdownLinkPresentation(href);
        const path =
          presentation.kind === "file" ? resolveFileLinkPath(workspaceRoot, presentation.path) : null;
        if (presentation.kind !== "file" || path === null) return;
        linkRequest.current?.abort();
        const request = new AbortController();
        linkRequest.current = request;
        void findFileLinkTarget(presentation.path, path, request.signal, source).then((found) => {
          if (request.signal.aborted) return;
          const fullPath =
            workspaceRoot && !isAbsolutePath(found)
              ? resolveWorkspaceFilePath(workspaceRoot, found)
              : found;
          const clipboardPath = fileChipClipboardPath(
            {
              ...target,
              ...(target.fullPath ? { fullPath } : {}),
              ...(target.relativePath
                ? {
                    relativePath:
                      resolveWorkspaceRelativeFilePath(workspaceRoot, fullPath) ?? target.relativePath,
                  }
                : {}),
            },
            actionId,
          );
          if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
        });
        return;
      }
      case "open-diff": {
        const filePath = changedPath(target.fullPath ?? target.relativePath);
        if (!filePath) return;
        linkRequest.current?.abort();
        solus.review.selectSection(environmentId, threadId, "session");
        navigation.navigate("ThreadReview", { environmentId, threadId, filePath });
        return;
      }
      case "open-file":
        onLinkPress(href, false, source);
        return;
      case "save":
        shareFileChip(target);
        return;
    }
  };
  const onPlaybackStart = () => linkRequest.current?.abort();
  const onPressPreview = (source: MessagePreviewSource) => {
    linkRequest.current?.abort();
    openPreview(scope, "kind" in source ? { file: source } : { video: source });
  };
  const renderImage: MarkdownImageRenderer = (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId,
      threadId,
      workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={onPlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => onLinkPress(image.href, true)}
          onPlaybackStart={onPlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name = media?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt("Open file"));
      const textStyle = input.markdownStyles.assistant.nativeTextStyle;
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt("Open {name}", { name })}
          onPress={() => onLinkPress(image.href, true)}
          style={{ color: textStyle.linkColor, fontSize: textStyle.fontSize, lineHeight: textStyle.lineHeight }}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, workspaceRoot);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) || INLINE_SVG_DATA_URL.test(imageSource.uri)
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          keepInitialFrame
          replySrc={image.href}
          actionsSource={media?.source.actionsSource}
          onPressPreview={onPressPreview}
        />
      );
    }
    if (
      media?.kind !== "image" ||
      !("resource" in media.source) ||
      media.source.resource._tag !== "media-file"
    ) {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={media.source.environmentId}
        resource={media.source.resource}
        alt={image.alt}
        replySrc={image.href}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={onPressPreview}
      />
    );
  };
  const renderViewedImage = (imagePath: string): ReactNode => {
    if (!workspaceRoot) return null;
    const path = workspaceRelativeImagePath(imagePath, workspaceRoot);
    if (!path) return null;
    const href = `./${path.split("/").map(encodeURIComponent).join("/")}`;
    const imageSource = classifyMarkdownImageSource(href, workspaceRoot);
    if (imageSource._tag !== "WorkspaceFile") return null;
    const viewedImage = resolveMediaSource(href, {
      threadId: input.sessionId,
      workspaceRoot,
      resolvedFilePath: imageSource.path,
    });
    if (viewedImage?.access !== "environment") return null;
    const media = resolveMarkdownMediaPreview(href, {
      environmentId,
      threadId,
      workspaceRoot,
      imageEmbed: true,
    });
    const actionsSource = media?.source.actionsSource;
    return (
      <ThreadMarkdownImage
        environmentId={environmentId}
        resource={viewedImage.resource}
        alt={viewedImage.name}
        srcFragment={viewedImage.srcFragment}
        actionsSource={
          actionsSource && "resource" in actionsSource
            ? { ...actionsSource, resource: viewedImage.resource }
            : undefined
        }
        onPressPreview={onPressPreview}
      />
    );
  };
  const sessionLabelOf = (href: string) => {
    const thread = resolveLinkedThread(href);
    return (thread && sessionLinkTitle(thread, solus.threads)) ?? gt("Thread");
  };
  const latest = useRef({
    onLinkPress,
    fileContextMenu,
    onFileContextMenuAction,
    renderImage,
    renderViewedImage,
    onPressPreview,
    onPlaybackStart,
    resolveImageSource,
    fileEmbedLabel: (href: string, standalone: boolean) =>
      markdownFileEmbedLabel(href, { environmentId, threadId, workspaceRoot }, standalone),
    sessionLabelOf,
  });
  latest.current = {
    onLinkPress,
    fileContextMenu,
    onFileContextMenuAction,
    renderImage,
    renderViewedImage,
    onPressPreview,
    onPlaybackStart,
    resolveImageSource,
    fileEmbedLabel: (href, standalone) =>
      markdownFileEmbedLabel(href, { environmentId, threadId, workspaceRoot }, standalone),
    sessionLabelOf,
  };
  const stable = useMemo(() => {
    const linkHandlers: MessageLinkHandlers = {
      onLinkPress: (href, source) => latest.current.onLinkPress(href, false, source),
      fileContextMenu: (href) => latest.current.fileContextMenu(href),
      onFileContextMenuAction: (href, actionId, source) =>
        latest.current.onFileContextMenuAction(href, actionId, source),
      onImagePress: (href, withGallery) => latest.current.onLinkPress(href, true, undefined, withGallery),
      resolveImageSource: (...args) => latest.current.resolveImageSource(...args),
      fileEmbedLabel: (href, standalone) => latest.current.fileEmbedLabel(href, standalone),
      sessionLinkLabel: (href) => latest.current.sessionLabelOf(href),
      linkCustomization: enrichedThreadLinkCustomization,
    };
    return {
      linkHandlers,
      renderImage: ((image) => latest.current.renderImage(image)) as MarkdownImageRenderer,
      renderViewedImage: (path: string) => latest.current.renderViewedImage(path),
      onPressPreview: (source: MessagePreviewSource) => latest.current.onPressPreview(source),
      onPlaybackStart: () => latest.current.onPlaybackStart(),
    };
  }, [scope, workspaceRoot, skills, changes]);
  const shown = preview?.scope === scope ? preview : null;
  return {
    ...stable,
    preview: {
      file: shown?.file ?? null,
      video: shown?.video ?? null,
      closeFile: () => setPreview((current) => (current === null ? null : { ...current, file: null })),
      closeVideo: () => setPreview((current) => (current === null ? null : { ...current, video: null })),
    },
  };
}

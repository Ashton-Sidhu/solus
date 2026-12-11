import { useGT } from "gt-react-native";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";
import { Image } from "expo-image";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { View, type ViewStyle } from "react-native";
import {
  getProjectFaviconCacheKey,
  getProjectFaviconResourceKey,
  isProjectFaviconFallbackUrl,
} from "@solus-mobile/lib/shared/projectFavicon";
import {
  hasManyFolders,
  PROJECT_ICON_LETTERS_MIN_SIZE,
  projectIconCells,
  type ProjectIconCell,
  type ProjectIconSource,
} from "@solus/client-core/project-icon";
import { projectFolders, withRepositoryKeys, type ProjectFolder } from "@solus/client-core/project-folders";
import { hostPathBaseName, hostPathKey } from "@solus/contracts/host-path";
import { useListened } from "@solus-mobile/app/app-context";
import { projectMark, PROJECT_TILE_COLORS } from "@solus/contracts/project-badge";
import { ProjectFavicons, type HeldReads } from "@solus-mobile/lib/client/projectFavicons";
import type { ProjectFaviconTarget } from "@solus-mobile/lib/client/projectFaviconCache";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { solus } from "../runtime";
import {
  projectAutoMonogram,
  projectIconTintClassName,
  projectTileLetters,
  resolveProjectIconGlyph,
  resolveProjectIconSymbol,
  type ProjectIconGlyph,
  type ProjectIconOverride,
} from "../lib/projectIcon";
import { useProjectFaviconColor } from "../lib/projectFaviconColor";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import { resolveProjectFaviconColorScheme } from "../lib/projectFaviconColorScheme";
import { projectFaviconFillsTile } from "../lib/projectFaviconFit";

import {
  beginProjectFaviconRequest,
  createProjectFaviconRequest,
  hasLoadedProjectFavicon,
  markProjectFaviconFailed,
  markProjectFaviconLoaded,
} from "../lib/projectFaviconRequests";

const projectFavicons = new ProjectFavicons({
  connectionFor: (hostId) => solus.connections.connection(hostId),
  connectionChanges: solus.connections.changes,
  cache: projectFaviconDatabaseCache,
});

const PROJECT_FOLDERS_READ = 8;
const NO_CELLS: ProjectIconCell<string>[] = [];

const NO_KEYS: readonly string[] = [];

function useHeldValues<T>(reads: HeldReads<T>, keys: readonly string[]): readonly T[] {
  const shown = useRef<readonly T[]>([]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = keys.map((key) => projectFavicons.changes.subscribe(key, listener));
      return () => stops.forEach((stop) => stop());
    },
    [keys],
  );
  const values = useSyncExternalStore(subscribe, () => {
    const held = shown.current;
    if (held.length === keys.length && keys.every((key, index) => reads.value(key) === held[index])) return held;
    shown.current = keys.map((key) => reads.value(key));
    return shown.current;
  });
  useEffect(() => {
    const releases = keys.map((key) => reads.hold(key));
    return () => releases.forEach((release) => release());
  }, [reads, keys]);
  return values;
}

function useProjectFaviconUrl(target: ProjectFaviconTarget | null): string | null {
  const key = target ? projectFavicons.urlKey(target) : null;
  const keys = useMemo(() => (key ? [key] : NO_KEYS), [key]);
  return useHeldValues(projectFavicons.urls, keys)[0] ?? null;
}

interface IconFolder {
  readonly name: string;
  readonly roots: readonly { readonly hostId: string; readonly path: string; readonly container?: boolean | undefined }[];
}

interface IconCellSource {
  readonly name: string;
  readonly urlKeys: readonly string[];
}

function useProjectIconCells(folders: readonly ProjectFolder[], enabled: boolean): ProjectIconCell<string>[] {
  const foldersKey = enabled
    ? JSON.stringify(
        folders.map(({ name, roots }) => ({
          name,
          roots: roots.map(({ hostId, path, container }) => ({ hostId, path, container })),
        })),
      )
    : "[]";
  const iconFolders = useMemo((): readonly IconFolder[] => JSON.parse(foldersKey), [foldersKey]);
  const containers = useMemo(
    () =>
      iconFolders.flatMap(({ roots }) => {
        const container = roots.find((root) => root.container);
        return container ? [projectFavicons.repositoriesKey(container.hostId, container.path)] : [];
      }),
    [iconFolders],
  );
  const repositories = useHeldValues(projectFavicons.repositories, containers);
  const sources = useMemo((): IconCellSource[] => {
    const urlKey = (hostId: string, cwd: string) =>
      projectFavicons.urlKey({ environmentId: hostId, cwd, faviconPath: null });
    let container = 0;
    return iconFolders
      .flatMap(({ name, roots }): IconCellSource[] => {
        const root = roots.find((candidate) => candidate.container);
        if (!root) return [{ name, urlKeys: roots.map(({ hostId, path }) => urlKey(hostId, path)) }];
        return (repositories[container++] ?? []).map((path) => ({
          name: hostPathBaseName(path),
          urlKeys: [urlKey(root.hostId, path)],
        }));
      })
      .slice(0, PROJECT_FOLDERS_READ);
  }, [iconFolders, repositories]);
  const urlKeys = useMemo(() => sources.flatMap((source) => source.urlKeys), [sources]);
  const urls = useHeldValues(projectFavicons.urls, urlKeys);
  return useMemo(() => {
    if (!enabled) return NO_CELLS;
    const urlOf = new Map(urlKeys.map((key, index) => [key, urls[index] ?? null]));
    return projectIconCells(
      sources.map(({ name, urlKeys: keys }) => ({
        name,
        favicon:
          keys.map((key) => urlOf.get(key) ?? null).find((url) => url !== null && !isProjectFaviconFallbackUrl(url)) ??
          null,
      })),
      (a, b) => a === b,
    );
  }, [enabled, sources, urlKeys, urls]);
}

export const ProjectFavicon = memo(function ProjectFavicon(props: {
  readonly environmentId: string;
  readonly open?: boolean;
  readonly size?: number;
  readonly projectTitle: string;
  readonly workspaceRoot?: string | null;
  readonly faviconPath?: string | null;
  readonly projectIcon?: ProjectIconOverride | null;
  readonly project?: ProjectIconSource;
}) {
  const size = props.size ?? 42;
  const symbol = resolveProjectIconSymbol(props.projectIcon);
  const glyph = resolveProjectIconGlyph(props.projectIcon, props.projectTitle);
  const faviconUrl = useProjectFaviconUrl(
    props.project || props.workspaceRoot == null || glyph !== null
      ? null
      : { environmentId: props.environmentId, cwd: props.workspaceRoot, faviconPath: props.faviconPath },
  );
  if (props.project) {
    return <ProjectBadge source={props.project} size={size} />;
  }
  const renderableFaviconUrl = isProjectFaviconFallbackUrl(faviconUrl) ? null : faviconUrl;
  const cacheKey =
    renderableFaviconUrl && props.workspaceRoot
      ? renderableFaviconUrl.startsWith("data:")
        ? getProjectFaviconResourceKey(props.environmentId, props.workspaceRoot, props.faviconPath)
        : getProjectFaviconCacheKey(props.environmentId, props.workspaceRoot, renderableFaviconUrl)
      : null;

  if (symbol !== null) {
    return (
      <SymbolView
        name={symbol.name}
        size={size}
        tintColorClassName={projectIconTintClassName(symbol.color)}
        type="monochrome"
      />
    );
  }

  if (glyph !== null) {
    return <ProjectIconGlyphView glyph={glyph} size={size} />;
  }

  return (
    <ProjectFaviconImage
      key={cacheKey}
      cacheKey={cacheKey}
      faviconUrl={renderableFaviconUrl}
      open={props.open}
      projectTitle={props.projectTitle}
      size={size}
    />
  );
});

export function ProjectBadge(props: { readonly source: ProjectIconSource; readonly size: number }) {
  const { source, size } = props;
  const mark = projectMark(source);
  const hostFolders = useListened(solus.threads.changes, solus.threads.folders);
  const folders = useMemo(
    () =>
      projectFolders({
        repositories: source.repositories,
        roots: withRepositoryKeys(source.roots, (root) =>
          hostFolders.find(
            ({ hostId, folder }) => hostId === root.hostId && hostPathKey(folder.path) === hostPathKey(root.path),
          )?.folder.repositoryKey,
        ),
      }),
    [hostFolders, source.repositories, source.roots],
  );
  const isShelf = hasManyFolders(folders);
  const cells = useProjectIconCells(folders, isShelf || !source.badge);
  if (!mark.emoji && !mark.letters) {
    return <SymbolView name="folder" size={size} tintColorClassName="accent-icon-subtle" type="monochrome" />;
  }
  const glyph: ProjectIconGlyph = mark.emoji
    ? { kind: "emoji", emoji: mark.emoji }
    : { kind: "monogram", text: mark.letters, color: mark.color };
  const colors = PROJECT_TILE_COLORS[mark.color];
  if (isShelf) return <ShelfTile glyph={glyph} color={colors.background} cells={cells} size={size} />;
  const tile = { width: size, height: size, borderRadius: size * 0.25 };
  const letters = (
    <View style={{ ...tile, overflow: "hidden", backgroundColor: colors.background }}>
      <ProjectIconGlyphView glyph={glyph} size={size} />
    </View>
  );
  return <FaviconCell uri={cells[0]?.favicon} style={tile} fallback={letters} />;
}

function ShelfTile(props: {
  readonly glyph: ProjectIconGlyph;
  readonly color: string;
  readonly cells: readonly ProjectIconCell<string>[];
  readonly size: number;
}) {
  const { glyph, color, cells, size } = props;
  const showsContent = size >= PROJECT_ICON_LETTERS_MIN_SIZE;
  const outer = size * 0.22;
  const inner = size * 0.11;
  const nameWidth = size * 0.53125;
  const cell = { width: size * 0.40625, height: size * 0.484, borderRadius: inner };
  return (
    <View style={{ width: size, height: size, flexDirection: "row", justifyContent: "space-between" }}>
      <View
        style={{
          width: nameWidth,
          height: size,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: color,
          borderTopLeftRadius: outer,
          borderBottomLeftRadius: outer,
          borderTopRightRadius: inner,
          borderBottomRightRadius: inner,
        }}
      >
        <TileText glyph={glyph} size={size} width={nameWidth} />
      </View>
      <View style={{ height: size, justifyContent: "space-between" }}>
        <ShelfCell cell={cells[0]} style={{ ...cell, borderTopRightRadius: outer }} color={color} tintOpacity={0.65} showsContent={showsContent} />
        <ShelfCell cell={cells[1]} style={{ ...cell, borderBottomRightRadius: outer }} color={color} tintOpacity={0.4} showsContent={showsContent} />
      </View>
    </View>
  );
}

type CellStyle = ViewStyle & { readonly width: number; readonly height: number };

function ShelfCell(props: {
  readonly cell: ProjectIconCell<string> | undefined;
  readonly style: CellStyle;
  readonly color: string;
  readonly tintOpacity: number;
  readonly showsContent: boolean;
}) {
  const { cell, style, showsContent } = props;
  if (!cell) return <View style={{ ...style, backgroundColor: props.color, opacity: props.tintOpacity }} />;
  const mark = projectMark({ name: cell.name });
  const colors = PROJECT_TILE_COLORS[mark.color];
  const letter = (
    <View style={{ ...style, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
      {showsContent ? (
        <AppText
          allowFontScaling={false}
          className="font-t3-bold"
          style={{
            color: colors.letter,
            fontSize: style.width * 0.8,
            lineHeight: style.height,
            textAlign: "center",
            includeFontPadding: false,
          }}
        >
          {Array.from(mark.letters)[0]}
        </AppText>
      ) : null}
    </View>
  );
  if (!cell.favicon) return letter;
  return (
    <ShelfFaviconCell
      uri={cell.favicon}
      style={style}
      folderColor={colors.background}
      showsContent={showsContent}
      fallback={letter}
    />
  );
}

function ShelfFaviconCell(props: {
  readonly uri: string;
  readonly style: CellStyle;
  readonly folderColor: string;
  readonly showsContent: boolean;
  readonly fallback: ReactNode;
}) {
  const { uri, style, showsContent } = props;
  const { themeAppearance } = useAppearancePreferences();
  const color = useProjectFaviconColor(resolveProjectFaviconColorScheme(uri, themeAppearance));
  return (
    <View style={style}>
      <View
        style={{
          ...style,
          position: "absolute",
          backgroundColor: color ?? props.folderColor,
          opacity: showsContent ? 0.2 : 1,
        }}
      />
      {showsContent ? <FaviconCell uri={uri} style={style} isInset fallback={props.fallback} /> : null}
    </View>
  );
}

function FaviconCell(props: {
  readonly uri: string | null | undefined;
  readonly style: CellStyle;
  readonly isInset?: boolean;
  readonly fallback: ReactNode;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const { themeAppearance } = useAppearancePreferences();
  const uri = useMemo(
    () => (props.uri ? resolveProjectFaviconColorScheme(props.uri, themeAppearance) : null),
    [props.uri, themeAppearance],
  );
  if (!uri || failedUri === uri) return props.fallback;
  const fills = projectFaviconFillsTile(uri);
  const imageSize = props.isInset && !fills ? "92%" : "100%";
  return (
    <FaviconTile style={props.style} fills={fills}>
      <Image
        source={{ uri }}
        cachePolicy="memory"
        contentFit={fills ? "cover" : "contain"}
        style={{ width: imageSize, height: imageSize }}
        onError={() => setFailedUri(uri)}
      />
    </FaviconTile>
  );
}

function FaviconTile(props: {
  readonly style: ViewStyle;
  readonly fills: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      style={{
        ...props.style,
        overflow: props.fills ? "hidden" : "visible",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.children}
    </View>
  );
}

function ProjectIconGlyphView(props: { readonly glyph: ProjectIconGlyph; readonly size: number }) {
  const { glyph, size } = props;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.25,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: glyph.kind === "monogram" ? PROJECT_TILE_COLORS[glyph.color].background : undefined,
      }}
    >
      <TileText glyph={glyph} size={size} width={size} />
    </View>
  );
}

function TileText(props: {
  readonly glyph: ProjectIconGlyph;
  readonly size: number;
  readonly width: number;
}) {
  const { glyph, size, width } = props;
  const isNarrow = width < size;
  if (glyph.kind === "emoji") {
    return (
      <AppText
        allowFontScaling={false}
        style={{ fontSize: width * 0.72, lineHeight: size, textAlign: "center", includeFontPadding: false }}
      >
        {glyph.emoji}
      </AppText>
    );
  }
  const letters = projectTileLetters(glyph.text, size);
  const scale = Array.from(letters).length === 1 ? (isNarrow ? 1 : 0.64) : isNarrow ? 0.54 : 0.5;
  return (
    <AppText
      allowFontScaling={false}
      numberOfLines={1}
      className="font-t3-bold"
      style={{
        color: PROJECT_TILE_COLORS[glyph.color].letter,
        fontSize: width * scale,
        lineHeight: size,
        textAlign: "center",
        includeFontPadding: false,
      }}
    >
      {letters}
    </AppText>
  );
}

function ProjectFaviconImage(props: {
  readonly cacheKey: string | null;
  readonly faviconUrl: string | null;
  readonly open?: boolean;
  readonly projectTitle: string;
  readonly size: number;
}) {
  const gt = useGT();
  const faviconRequest = createProjectFaviconRequest(props.cacheKey, props.faviconUrl);
  useLayoutEffect(() => {
    if (faviconRequest === null) return;
    return beginProjectFaviconRequest(faviconRequest);
  }, [faviconRequest]);

  const [status, setStatus] = useState<"loading" | "loaded" | "error">(() =>
    props.faviconUrl?.startsWith("data:") || hasLoadedProjectFavicon(props.cacheKey)
      ? "loaded"
      : "loading",
  );

  const { themeAppearance } = useAppearancePreferences();
  const requestFaviconUrl = faviconRequest?.faviconUrl;
  const inlineFaviconUrl = useMemo(
    () =>
      requestFaviconUrl?.startsWith("data:")
        ? resolveProjectFaviconColorScheme(requestFaviconUrl, themeAppearance)
        : null,
    [requestFaviconUrl, themeAppearance],
  );

  const showImage = faviconRequest !== null && status === "loaded";
  const fills = inlineFaviconUrl !== null && projectFaviconFillsTile(inlineFaviconUrl);
  const fallbackGlyph = showImage ? null : projectAutoMonogram(props.projectTitle);

  return (
    <FaviconTile
      style={{ width: props.size, height: props.size, borderRadius: props.size * 0.25 }}
      fills={fills}
    >
      {showImage ? null : fallbackGlyph ? (
        <ProjectIconGlyphView glyph={fallbackGlyph} size={props.size} />
      ) : (
        <SymbolView
          name={{ ios: "folder.fill", android: props.open ? "folder_open" : "folder" }}
          size={props.size}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      )}

      {faviconRequest !== null ? (
        <Image
          key={faviconRequest.faviconUrl}
          source={
            inlineFaviconUrl !== null
              ? { uri: inlineFaviconUrl }
              : { uri: faviconRequest.faviconUrl, cacheKey: faviconRequest.cacheKey }
          }
          cachePolicy={inlineFaviconUrl !== null ? "memory" : "memory-disk"}
          recyclingKey={faviconRequest.cacheKey}
          accessibilityLabel={gt("{projectTitle} favicon", { projectTitle: props.projectTitle })}
          style={{
            width: props.size,
            height: props.size,
            ...(showImage ? {} : { position: "absolute" as const, opacity: 0 }),
          }}
          contentFit={fills ? "cover" : "contain"}
          onLoad={() => {
            if (!markProjectFaviconLoaded(faviconRequest)) return;
            setStatus("loaded");
          }}
          onError={() => {
            if (!markProjectFaviconFailed(faviconRequest)) return;
            setStatus("error");
          }}
        />
      ) : null}
    </FaviconTile>
  );
}

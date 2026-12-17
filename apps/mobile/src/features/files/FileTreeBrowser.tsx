import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Button } from "../../components/ui/Button";
import { LegendList } from "@legendapp/list/react-native";
import type { CheckoutTree, CheckoutTreeView } from "@solus-mobile/features/files/checkout-tree";
import type { TreeRow } from "@solus-mobile/features/files/lib/file-tree";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { T, useGT } from "gt-react-native";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";

import { AppText as Text } from "../../components/ui/AppText";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { resolveWorkspaceFilePath } from "./filePath";

const OPTIMISTIC_SELECTION_TIMEOUT_MS = 1_000;

const FileTreeRow = memo(function FileTreeRow(props: {
  readonly row: TreeRow;
  readonly cwd: string;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly loading: boolean;
  readonly onPressDirectory: (path: string) => void;
  readonly onPreviewFile: (path: string) => void;
  readonly onPressFile: (path: string) => void;
  readonly onOpenFileInNewScreen?: (path: string) => void;
}) {
  const { row } = props;
  const gt = useGT();
  const canOpenInNewScreen = !row.isDir && props.onOpenFileInNewScreen !== undefined;

  return (
    <Menu
      shouldOpenOnLongPress
      actions={[
        ...(canOpenInNewScreen
          ? [{ id: "open-in-new-screen", title: gt("Open in new screen"), image: "plus.square.on.square" }]
          : []),
        { id: "copy-path", title: gt("Copy path"), image: "doc.on.doc" },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "open-in-new-screen") {
          props.onOpenFileInNewScreen?.(row.path);
        } else if (nativeEvent.event === "copy-path") {
          copyTextWithHaptic(resolveWorkspaceFilePath(props.cwd, row.path));
        }
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.path}
        accessibilityState={{ selected: props.selected }}
        onPressIn={() => {
          if (!row.isDir) props.onPreviewFile(row.path);
        }}
        onPress={() => {
          if (row.isDir) props.onPressDirectory(row.path);
          else props.onPressFile(row.path);
        }}
        className={cn(
          "mx-2 min-h-[46px] flex-row items-center gap-2 rounded-[12px] px-2 active:bg-subtle android:min-h-[48px]",
          props.selected && "bg-thread-selected",
        )}
        style={{ paddingLeft: 8 + row.depth * 18 }}
      >
        {row.isDir ? (
          <SymbolView
            name={props.expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        ) : (
          <View className="w-3" />
        )}
        <PierreEntryIcon path={row.path} kind={row.isDir ? "directory" : "file"} size={17} />
        <Text
          className={cn(
            "min-w-0 flex-1 text-sm leading-normal",
            props.selected
              ? "font-t3-bold text-thread-selected-foreground"
              : "font-t3-medium text-foreground-secondary",
          )}
          numberOfLines={1}
        >
          {row.name}
        </Text>
        {row.isDir && props.expanded && props.loading ? (
          <AppActivityIndicator
            size="small"
            accessibilityLabel={gt("Loading {name}", { name: row.name })}
          />
        ) : null}
      </Pressable>
    </Menu>
  );
});

export function FileTreeBrowser(props: {
  readonly cwd: string;
  readonly tree: CheckoutTree | null;
  readonly view: CheckoutTreeView;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly searchQuery: string;
  readonly selectedPath: string | null;
  readonly onPreviewFile?: (path: string) => void;
  readonly onSelectFile: (path: string) => void;
  readonly onOpenFileInNewScreen?: (path: string) => void;
}) {
  const { tree, view, onPreviewFile, onSelectFile, onOpenFileInNewScreen, selectedPath: controlledSelectedPath } = props;
  const { expandedPaths, loadingPaths } = view;
  const isSearching = props.searchQuery.trim().length > 0;
  const gt = useGT();
  const [pendingSelection, setPendingSelection] = useState<{
    readonly path: string;
    readonly selectedPathAtPress: string | null;
  } | null>(null);
  const headerInset = useContentTopInset();
  const bottomInset = useContentBottomInset();
  const pendingSelectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedPath =
    pendingSelection?.selectedPathAtPress === controlledSelectedPath
      ? pendingSelection.path
      : controlledSelectedPath;

  useEffect(() => {
    tree?.reveal(controlledSelectedPath);
  }, [tree, controlledSelectedPath]);

  useEffect(
    () => () => {
      if (pendingSelectionTimeoutRef.current !== null) {
        clearTimeout(pendingSelectionTimeoutRef.current);
      }
    },
    [],
  );

  const latest = useRef({ controlledSelectedPath, onPreviewFile, onSelectFile, onOpenFileInNewScreen });
  useLayoutEffect(() => {
    latest.current = { controlledSelectedPath, onPreviewFile, onSelectFile, onOpenFileInNewScreen };
  });
  const toggleDirectory = useCallback((path: string) => tree?.toggle(path), [tree]);
  const previewFile = useCallback((path: string) => latest.current.onPreviewFile?.(path), []);
  const openFileInNewScreen = useCallback(
    (path: string) => latest.current.onOpenFileInNewScreen?.(path),
    [],
  );
  const handleSelectFile = useCallback((path: string) => {
    if (pendingSelectionTimeoutRef.current !== null) {
      clearTimeout(pendingSelectionTimeoutRef.current);
    }
    setPendingSelection({
      path,
      selectedPathAtPress: latest.current.controlledSelectedPath,
    });
    pendingSelectionTimeoutRef.current = setTimeout(() => {
      pendingSelectionTimeoutRef.current = null;
      setPendingSelection((current) => (current?.path === path ? null : current));
    }, OPTIMISTIC_SELECTION_TIMEOUT_MS);
    latest.current.onSelectFile(path);
  }, []);
  const renderItem = ({ item }: { readonly item: TreeRow }) => (
    <FileTreeRow
      cwd={props.cwd}
      row={item}
      selected={!item.isDir && item.path === selectedPath}
      expanded={item.isDir && (isSearching || expandedPaths.has(item.path))}
      loading={loadingPaths.has(item.path)}
      onPressDirectory={toggleDirectory}
      onPreviewFile={previewFile}
      onPressFile={handleSelectFile}
      onOpenFileInNewScreen={onOpenFileInNewScreen ? openFileInNewScreen : undefined}
    />
  );

  const extraData = useMemo(
    () => ({ expandedPaths, loadingPaths, selectedPath, isSearching }),
    [expandedPaths, loadingPaths, selectedPath, isSearching],
  );
  const refresh = () => void tree?.refresh();

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled={false}
      contentInset={{ top: headerInset, bottom: bottomInset }}
      alwaysBounceVertical
      className="flex-1"
      data={view.rows}
      keyExtractor={(item) => item.path}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      estimatedItemSize={Platform.OS === "android" ? 48 : 46}
      recycleItems
      maintainVisibleContentPosition
      extraData={extraData}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 8 }}
      refreshControl={
        <RefreshControl refreshing={view.isRefreshing} onRefresh={refresh} />
      }
      renderItem={renderItem}
      ListHeaderComponent={
        <>
          {props.error && view.rows.length > 0 ? (
            <Text accessibilityRole="alert" className="mx-4 my-2 text-xs text-foreground-muted">
              {props.error}
            </Text>
          ) : null}
          {view.isSearchTruncated ? (
            <Text className="mx-4 my-2 text-xs text-foreground-muted">
              <T>More search results available. Refine your search to see them.</T>
            </Text>
          ) : null}
        </>
      }
      ListEmptyComponent={
        <View className="px-4 py-5">
          {props.error ? (
            <>
              <Text className="text-sm font-t3-bold text-foreground">
                <T>Files unavailable</T>
              </Text>
              <Text
                accessibilityRole="alert"
                className="mt-1 text-xs leading-normal text-foreground-muted"
              >
                {props.error}
              </Text>
              <View className="mt-3">
                <Button
                  label={gt("Try again")}
                  tone="secondary"
                  onPress={refresh}
                  disabled={props.isPending}
                />
              </View>
            </>
          ) : props.isPending ? (
            <AppActivityIndicator size="small" />
          ) : (
            <>
              <Text className="text-sm font-t3-bold text-foreground">
                <T>No files found</T>
              </Text>
              <Text className="mt-1 text-xs leading-normal text-foreground-muted">
                {isSearching
                  ? gt("Try a different search.")
                  : gt("The workspace is empty.")}
              </Text>
            </>
          )}
        </View>
      }
    />
  );
}

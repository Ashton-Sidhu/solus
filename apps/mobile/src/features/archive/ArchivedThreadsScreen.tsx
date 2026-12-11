import { defaultHostDisplay, displayHosts } from "@solus/client-core/host-display";
import type { SessionRecord } from "@solus/contracts/types";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { hostDisplayPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Button } from "../../components/ui/Button";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { T, useGT } from "gt-react-native";
import { memo, useCallback, useMemo, useRef, type ComponentProps } from "react";
import { useWindowDimensions, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { RelativeTime } from "../../components/RelativeTime";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { solus } from "../../runtime";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import type { ArchiveHost } from "./archived-sessions";
import {
  archivedAtOf,
  archivedSessionTitle,
  type ArchivedSessionGroup,
  type ArchivedSessionSortOrder,
} from "./archivedThreadList";
import { SettingsScreenContent } from "../settings/components/SettingsScreen";

function ArchivedThreadsHeader(props: {
  readonly hosts: ReadonlyArray<ArchiveHost>;
  readonly searchQuery: string;
  readonly selectedHostId: string | null;
  readonly sortOrder: ArchivedSessionSortOrder;
  readonly onHostChange: (hostId: string | null) => void;
  readonly onRefresh: () => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSortOrderChange: (sortOrder: ArchivedSessionSortOrder) => void;
}) {
  const display =
    useDevicePreference(solus.devicePreferences, hostDisplayPreference) ?? defaultHostDisplay;
  const navigation = useNavigation();
  const gt = useGT();
  const { width } = useWindowDimensions();
  const hasCustomFilter = props.selectedHostId !== null || props.sortOrder !== "newest";
  return (
    <AppBar
      title={gt("Archived threads")}
      onBack={() => navigation.goBack()}
      search={{
        value: props.searchQuery,
        onChangeText: props.onSearchQueryChange,
        placeholder: gt("Search archived threads"),
        compactPlaceholder: gt("Search", { $context: "search field placeholder" }),
        mode: "inline",
        compactToolbar: width < 700,
      }}
      menus={[
        {
          title: gt("Archived thread options"),
          icon: hasCustomFilter
            ? "line.3.horizontal.decrease.circle.fill"
            : "line.3.horizontal.decrease.circle",
          items: [
            {
              id: "environment",
              title: gt("Environment", { $context: "filter menu heading" }),
              items: [
                {
                  id: "all-environments",
                  title: gt("All environments"),
                  selected: props.selectedHostId === null,
                  onPress: () => props.onHostChange(null),
                },
                ...displayHosts(display, props.hosts, (host) => host.hostId).map((host) => ({
                  id: `environment:${host.hostId}`,
                  title: host.label,
                  selected: props.selectedHostId === host.hostId,
                  onPress: () => props.onHostChange(host.hostId),
                })),
              ],
            },
            {
              id: "sort",
              title: gt("Sort by archived date"),
              items: [
                {
                  id: "sort:newest",
                  title: gt("Newest first"),
                  selected: props.sortOrder === "newest",
                  onPress: () => props.onSortOrderChange("newest"),
                },
                {
                  id: "sort:oldest",
                  title: gt("Oldest first"),
                  selected: props.sortOrder === "oldest",
                  onPress: () => props.onSortOrderChange("oldest"),
                },
              ],
            },
            {
              id: "refresh",
              title: gt("Refresh archived threads"),
              onPress: props.onRefresh,
            },
          ],
        },
      ]}
    />
  );
}

type ArchivedListItem =
  | {
      readonly kind: "folder";
      readonly key: string;
      readonly group: ArchivedSessionGroup;
    }
  | {
      readonly kind: "session";
      readonly key: string;
      readonly hostId: string;
      readonly hostLabel: string | null;
      readonly canOperate: boolean;
      readonly isFirst: boolean;
      readonly isLast: boolean;
      readonly record: SessionRecord;
    };

function FolderGroupLabel(props: { readonly group: ArchivedSessionGroup }) {
  const { group } = props;
  return (
    <View className="flex-row items-center gap-2.5 px-1 pb-2">
      <ProjectFavicon
        environmentId={group.hostId}
        projectTitle={group.folderTitle}
        size={18}
        workspaceRoot={group.folderPath}
      />
      <Text
        className="flex-1 text-xs font-t3-medium tracking-[0.5px] uppercase text-foreground-muted"
        numberOfLines={1}
      >
        {group.folderTitle}
      </Text>
      {group.hostLabel ? (
        <View className="max-w-[42%] flex-row items-center gap-1">
          <EnvironmentMachineSymbol
            kind="server"
            size={10}
            tintColorClassName="accent-foreground-tertiary"
          />
          <Text className="shrink text-2xs text-foreground-tertiary" numberOfLines={1}>
            {group.hostLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const ArchivedSessionRow = memo(function ArchivedSessionRow(props: {
  readonly canOperate: boolean;
  readonly cardColor: ComponentProps<typeof ThreadSwipeable>["backgroundColor"];
  readonly fullSwipeWidth: number;
  readonly hostId: string;
  readonly hostLabel: string | null;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
  readonly onUnarchive: (hostId: string, sessionId: string) => void;
  readonly record: SessionRecord;
}) {
  const gt = useGT();
  const { hostId, record } = props;
  const title = archivedSessionTitle(record);
  const rowKey = threadKey(hostId, record.sessionId);

  const subtitle = [props.hostLabel, record.branch].filter((part): part is string =>
    Boolean(part),
  );
  const rowContent = (
    <View
      className={`flex-row items-center gap-3 bg-grouped-card px-4 py-3 ${props.isLast ? "" : "border-b border-separator"}`}
    >
      <View className="h-[34px] w-[34px] items-center justify-center rounded-[11px] bg-subtle">
        <SymbolView
          name="archivebox.fill"
          size={15}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </View>

      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text
            className="min-w-0 flex-1 text-base font-t3-bold leading-snug text-foreground"
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text className="min-w-[30px] text-right text-xs tabular-nums text-foreground-tertiary">
            <RelativeTime timestamp={new Date(archivedAtOf(record)).toISOString()} />
          </Text>
        </View>
        {subtitle.length > 0 ? (
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name="arrow.triangle.branch"
              size={10}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 font-mono text-2xs text-foreground-tertiary"
              numberOfLines={1}
            >
              {subtitle.join(" · ")}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
  const containerStyle = {
    borderTopLeftRadius: props.isFirst ? 20 : 0,
    borderTopRightRadius: props.isFirst ? 20 : 0,
    borderBottomLeftRadius: props.isLast ? 20 : 0,
    borderBottomRightRadius: props.isLast ? 20 : 0,
    overflow: "hidden" as const,
  };
  if (!props.canOperate) return <View style={containerStyle}>{rowContent}</View>;

  return (
    <ThreadSwipeable
      resetKey={rowKey}
      threadKey={rowKey}
      backgroundColor={props.cardColor}
      containerStyle={containerStyle}
      fullSwipeWidth={props.fullSwipeWidth}
      secondaryAction={null}
      onSwipeableClose={props.onSwipeableClose}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={{
        accessibilityLabel: gt("Unarchive {title}", { title }),
        icon: "arrow.uturn.backward",
        label: gt("Unarchive", { $context: "verb, swipe action" }),
        onPress: () => props.onUnarchive(hostId, record.sessionId),
      }}
      simultaneousWith={props.simultaneousSwipeGesture}
      threadTitle={title}
    >
      {() => rowContent}
    </ThreadSwipeable>
  );
});

function ArchiveError(props: { readonly message: string; readonly onRetry: () => void }) {
  const gt = useGT();
  return (
    <View className="rounded-[20px] border border-danger-border bg-danger p-4">
      <Text className="text-base font-t3-bold text-danger-foreground">
        <T>Could not load every archive</T>
      </Text>
      <Text className="mt-1 text-sm text-foreground-muted">{props.message}</Text>
      <View className="mt-3">
        <Button label={gt("Try again")} tone="secondary" onPress={props.onRetry} />
      </View>
    </View>
  );
}

export function ArchivedThreadsScreen(props: {
  readonly hosts: ReadonlyArray<ArchiveHost>;
  readonly error: string | null;
  readonly groups: ReadonlyArray<ArchivedSessionGroup>;
  readonly isLoading: boolean;
  readonly searchQuery: string;
  readonly selectedHostId: string | null;
  readonly sortOrder: ArchivedSessionSortOrder;
  readonly onHostChange: (hostId: string | null) => void;
  readonly onRefresh: () => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSortOrderChange: (sortOrder: ArchivedSessionSortOrder) => void;
  readonly onUnarchive: (hostId: string, sessionId: string) => void;
}) {
  const gt = useGT();
  const { width: windowWidth } = useWindowDimensions();
  const cardColor = useUniwindTheme()["--color-grouped-card"];
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const archiveScrollGesture = useNativeGesture();
  const listItems = useMemo<ReadonlyArray<ArchivedListItem>>(() => {
    const connectedHostIds = new Set(
      props.hosts.filter((host) => host.isConnected).map((host) => host.hostId),
    );
    const items: ArchivedListItem[] = [];
    for (const group of props.groups) {
      items.push({ kind: "folder", key: `${group.key}:folder`, group });
      group.records.forEach((record, index) => {
        items.push({
          kind: "session",
          key: threadKey(group.hostId, record.sessionId),
          hostId: group.hostId,
          hostLabel: group.hostLabel,
          canOperate: connectedHostIds.has(group.hostId),
          isFirst: index === 0,
          isLast: index === group.records.length - 1,
          record,
        });
      });
    }
    return items;
  }, [props.groups, props.hosts]);
  const handleSwipeableWillOpen = useCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current && openSwipeableRef.current !== methods) {
      openSwipeableRef.current.close();
    }
    openSwipeableRef.current = methods;
  }, []);
  const handleSwipeableClose = useCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  }, []);
  const isInitialLoad = props.isLoading && props.groups.length === 0 && props.error === null;
  const isFiltered = props.searchQuery.trim().length > 0 || props.selectedHostId !== null;
  const renderListItem = ({ item }: { item: ArchivedListItem }) => {
    if (item.kind === "folder") {
      return (
        <View className="pt-4">
          <FolderGroupLabel group={item.group} />
        </View>
      );
    }

    return (
      <ArchivedSessionRow
        canOperate={item.canOperate}
        cardColor={cardColor}
        fullSwipeWidth={windowWidth - 32}
        hostId={item.hostId}
        hostLabel={item.hostLabel}
        isFirst={item.isFirst}
        isLast={item.isLast}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        onUnarchive={props.onUnarchive}
        simultaneousSwipeGesture={archiveScrollGesture}
        record={item.record}
      />
    );
  };
  const listEmptyComponent = useMemo(() => {
    if (isInitialLoad) {
      return (
        <View className="items-center py-16">
          <AppActivityIndicator colorClassName="accent-icon" />
          <Text className="mt-3 text-sm text-foreground-muted">
            <T>Loading archive...</T>
          </Text>
        </View>
      );
    }

    return (
      <EmptyState
        detail={
          isFiltered
            ? gt("Try another search or environment.")
            : gt("Threads you archive will appear here.")
        }
        title={isFiltered ? gt("No matching threads") : gt("No archived threads")}
      />
    );
  }, [gt, isFiltered, isInitialLoad]);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <ArchivedThreadsHeader
        hosts={props.hosts}
        searchQuery={props.searchQuery}
        onHostChange={props.onHostChange}
        onRefresh={props.onRefresh}
        onSearchQueryChange={props.onSearchQueryChange}
        onSortOrderChange={props.onSortOrderChange}
        selectedHostId={props.selectedHostId}
        sortOrder={props.sortOrder}
      />

      <SettingsScreenContent>
        <GestureDetector gesture={archiveScrollGesture}>
          <LegendList
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            contentContainerStyle={{
              paddingBottom: 32,
              paddingHorizontal: 16,
              paddingTop: 4,
            }}
            contentInsetAdjustmentBehavior="automatic"
            data={listItems}
            estimatedItemSize={62}
            getItemType={(item) => item.kind}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item) => item.key}
            ListEmptyComponent={listEmptyComponent}
            ListHeaderComponent={
              props.error ? <ArchiveError message={props.error} onRetry={props.onRefresh} /> : null
            }
            onScrollBeginDrag={() => openSwipeableRef.current?.close()}
            refreshControl={
              <RefreshControl
                onRefresh={props.onRefresh}
                refreshing={props.isLoading && !isInitialLoad}
                tintColorClassName={String("accent-icon")}
              />
            }
            renderItem={renderListItem}
            showsVerticalScrollIndicator={false}
          />
        </GestureDetector>
      </SettingsScreenContent>
    </View>
  );
}

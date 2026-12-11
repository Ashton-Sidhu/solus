import { useHostDisplay } from "../../lib/use-host-display";
import { draftPathOnHost, prepareDraftCheckout, type DraftAttachmentSource } from "./draft-checkout";
import { continuePickerRows } from "@solus-mobile/features/conversation/lib/session-continuation";
import { continuationTargets, useContinueBlock } from "./session-continuation";
import { stayingChangedFilesText } from "./continue-block-text";
import { StackActions, type StaticScreenProps } from "@react-navigation/native";
import { useSessionController, useSessionStore } from "./use-session-controller";
import { useDraftStart } from "./use-draft-start";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { WorktreeRepositoryOption, WorktreeRepositoryRunSelection } from "./session-repositories";
import { EmptyState } from "../../components/ui/EmptyState";
import { solus } from "../../runtime";
import { getComposerDraftSnapshot, retargetNewTaskDraft } from "./composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useListened } from "@solus-mobile/app/app-context";
import { sanitizeNewRefName } from "@solus-mobile/features/git/lib/branch-names";
import { sessionCheckout, useCheckoutBranchList } from "./git/CheckoutGit";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SelectionRow } from "../../components/ui/SelectionRow";
import type { BranchRef } from "@solus/contracts/git-types";
import type { HostRow } from "@solus-mobile/features/workspace/host-rows";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { m, type MessageResolver } from "../../i18n/messages";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { cn } from "../../lib/cn";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import type { AppBarSearch } from "../../components/ui/AppBar";
import { hostRows } from "../layout/workspace/host-stores";
import { filterNewTaskBranches } from "./new-task-context-presentation";
import { useDebouncedValue } from "../files/useDebouncedValue";

import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { environmentStatusText } from "../connection/environmentStatusText";
import type { HostReadiness } from "@solus/client-core/host-readiness";

const BRANCH_SEARCH_DEBOUNCE_MS = 150;
const NO_BRANCHES: readonly BranchRef[] = [];

function branchBadgeLabel(
  branch: BranchRef,
  folderPath: string | null,
  resolve: MessageResolver,
): string | null {
  if (branch.current) {
    return resolve(msg("current", { $context: "branch badge, the checked-out branch" }));
  }
  if (branch.worktreePath && branch.worktreePath !== folderPath) {
    return resolve(msg("worktree", { $context: "branch badge, checked out in another worktree" }));
  }
  if (branch.remoteOnly) {
    return resolve(msg("remote", { $context: "branch badge, a remote-tracking branch" }));
  }
  if (branch.isDefault) {
    return resolve(msg("default", { $context: "branch badge, the repository default branch" }));
  }
  return null;
}

function HostPickerRow(props: {
  pin: { pinned: boolean; toggle: () => void };
  host: HostRow;
  selected: boolean;
  disabled: boolean;
  isLast: boolean;
  onPress: () => void;
}) {
  const messages = useMessages();
  const { host } = props;
  return (
    <PickerRow
      pin={props.pin}
      title={host.label}
      selected={props.selected}
      disabled={props.disabled}
      isLast={props.isLast}
      onPress={props.onPress}
      detail={environmentStatusText(host.readiness, messages)}
      connection={{ readiness: host.readiness, error: host.problem, hostId: host.hostId }}
    />
  );
}

function PickerRow(props: {
  title: string;
  detail: string | null;
  pin?: { pinned: boolean; toggle: () => void };
  connection?: { readiness: HostReadiness; error: string | null; hostId: string };
  selected: boolean;
  disabled: boolean;
  isLast: boolean;
  onPress: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const connection = props.connection;
  const status = props.detail;
  return (
    <View className={cn("bg-grouped-card", !props.isLast && "border-b border-border-subtle")}>
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel={status ? `${props.title}, ${status}` : props.title}
          accessibilityState={{ checked: props.selected }}
          disabled={props.disabled}
          onPress={props.onPress}
          className="min-h-16 flex-1 flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
        >
          <EnvironmentMachineSymbol
            kind="server"
            size={20}
            tintColorClassName="accent-icon-muted"
          />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base font-t3-medium text-foreground" numberOfLines={1}>
              {props.title}
            </Text>
            {status ? (
              <View className="flex-row items-center gap-1.5">
                {connection ? <ConnectionStatusDot state={connection.readiness} pulse={false} size={6} /> : null}
                <Text className="shrink text-xs text-foreground-muted" numberOfLines={2}>
                  {status}
                </Text>
              </View>
            ) : null}
          </View>
          {props.selected ? (
            <SymbolView name="checkmark" size={16} tintColorClassName="accent-icon" />
          ) : null}
        </Pressable>
        {props.pin && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${props.pin.pinned ? "Unpin" : "Pin"} ${props.title}`} onPress={props.pin.toggle} className="min-h-11 min-w-11 items-center justify-center">
            <SymbolView name={props.pin.pinned ? "pin.slash" : "pin"} size={16} tintColorClassName="accent-icon" />
          </Pressable>
        )}
        {connection ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            expanded
              ? gt("Hide connection details for {title}", { title: props.title })
              : gt("Show connection details for {title}", { title: props.title })
          }
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-11 min-w-11 items-center justify-center active:opacity-65"
        >
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={13}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        ) : null}
      </View>
      {expanded && connection ? (
        <View className="gap-3 px-4 pb-4">
          <Text className="text-sm text-foreground-muted">
            {connection.error ?? status}
          </Text>
          {connection.readiness !== "ready" ? (
            <Button
              label={gt("Reconnect now")}
              onPress={() => void solus.connections.retry(connection.hostId)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function PickerSurface(props: { readonly children: ReactNode }) {
  return (
    <View
      className={
        Platform.OS === "android"
          ? "overflow-hidden rounded-[28px] bg-grouped-card"
          : "overflow-hidden rounded-2xl bg-grouped-card"
      }
    >
      {props.children}
    </View>
  );
}

type DraftEnvironmentParams = { draftId: string; environmentId: string; source?: DraftAttachmentSource; solusProjectId?: string | null };

export function NewTaskEnvironmentPickerRouteScreen({
  route,
}: StaticScreenProps<
  DraftEnvironmentParams | { continueOn: { environmentId: string; threadId: string } }
>) {
  const params = route.params;
  return "continueOn" in params
    ? <ContinueEnvironmentPicker {...params.continueOn} />
    : <DraftEnvironmentPicker route={{ params }} />;
}

function ContinueEnvironmentPicker(props: { environmentId: string; threadId: string }) {
  const { environmentId, threadId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const store = useSessionStore(props);
  const block = useContinueBlock(environmentId, threadId);
  const targets = useHostQuery(continuationTargets, continuationTargets.key(environmentId, threadId));
  const [starting, setStarting] = useState<string | null>(null);
  const currentLabel = useListened(hostRows.changes, () => hostRows.row(environmentId)?.label);
  const display = useHostDisplay();
  const rows = display.rows(continuePickerRows(
    { hostId: environmentId, label: currentLabel ?? gt("This host") },
    targets.data?.targets ?? [],
    block,
    starting,
  ), (host) => host.hostId);
  const stayingNote = stayingChangedFilesText(targets.data?.stayingChangedFiles ?? 0, gt);
  const choose = async (hostId: string) => {
    if (!store) return;
    void Haptics.selectionAsync();
    setStarting(hostId);
    const failure = await store.controller.continueOnHost(hostId).then(
      () => null,
      (error: Error) => error.message || gt("Could not continue on that host."),
    );
    setStarting(null);
    if (failure !== null) {
      Dialog.alert(gt("Could not continue on that host."), failure);
      return;
    }
    if (navigation.isFocused()) navigation.goBack();
  };
  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar title={gt("Continue on another host")} hideBottomBorder onBack={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingBottom: Math.max(insets.bottom, 16) + 16,
            paddingHorizontal: 16,
            paddingTop: 16,
          }}
          showsVerticalScrollIndicator={false}
        >
          {targets.data === null && targets.error ? (
            <Text className="text-sm text-foreground-muted">{targets.error.message}</Text>
          ) : targets.data === null ? (
            <AppActivityIndicator accessibilityLabel={gt("Loading hosts")} />
          ) : (
            <PickerSurface>
              {rows.map((row, index) => (
                <PickerRow
                  key={row.hostId}
                  pin={{ pinned: display.pinned.includes(row.hostId), toggle: () => display.toggle("pinned", row.hostId) }}
                  title={row.label}
                  detail={row.reason}
                  selected={row.isCurrent}
                  disabled={row.disabled || !store}
                  isLast={index === rows.length - 1}
                  onPress={() => (row.isCurrent ? navigation.goBack() : void choose(row.hostId))}
                />
              ))}
            </PickerSurface>
          )}
          {targets.data !== null && !rows.some((row) => !row.isCurrent) ? (
            <Text className="pt-3 text-sm text-foreground-muted">{gt("No other host")}</Text>
          ) : null}
          {targets.data !== null && stayingNote ? (
            <Text className="px-1 pt-2 text-xs text-foreground-muted">{stayingNote}</Text>
          ) : null}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function DraftEnvironmentPicker({ route }: { route: { params: DraftEnvironmentParams } }) {
  const gt = useGT();
  const navigation = useNavigation();
  const hosts = useListened(hostRows.changes, hostRows.rows);
  const display = useHostDisplay();
  const visible = display.rows(hosts, (host) => host.hostId);
  const selectDetail = useSelectWorkspaceDetail();
  const insets = useSafeAreaInsets();
  const { draftId, environmentId, source } = route.params;
  const choose = (targetHostId: string) => {
    void Haptics.selectionAsync();
    if (targetHostId === environmentId) {
      navigation.goBack();
      return;
    }
    const stamp = getComposerDraftSnapshot(draftId).project;
    const solusProjectId = route.params.solusProjectId === undefined
      ? stamp?.solusProjectId
      : route.params.solusProjectId;
    const path = stamp && draftPathOnHost(stamp.projectId, environmentId, targetHostId, solusProjectId);
    if (path) {
      const target = {
        environmentId: targetHostId,
        projectId: path,
        ...(solusProjectId !== undefined && { solusProjectId }),
      };
      try {
        const threadId = source && prepareDraftCheckout(source, targetHostId, path);
        retargetNewTaskDraft(draftId, target);
        selectDetail({
          name: "Thread",
          params: { ...(threadId && { threadId }), draft: { ...target, draftId } },
        });
      } catch (error) {
        Dialog.alert(gt("Could not switch machine"), String(error));
      }
    } else if (stamp && stamp.projectId !== "~") {
      Dialog.alert(gt("Could not switch machine"), gt("This host has no matching checkout for this draft."));
    } else {
      navigation.dispatch(
        StackActions.replace("NewTaskProject", { draftId, environmentId: targetHostId, source }),
      );
    }
  };
  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar title={gt("Environment")} hideBottomBorder onBack={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingBottom: Math.max(insets.bottom, 16) + 16,
            paddingHorizontal: 16,
            paddingTop: 16,
          }}
          showsVerticalScrollIndicator={false}
        >
          {visible.length === 0 && hosts.length > 0 && (
            <Text className="text-sm text-foreground-muted">{gt("Hosts are hidden. Show them in Settings → Environments.")}</Text>
          )}
          <PickerSurface>
            {visible.map((host, index) => (
              <HostPickerRow
                key={host.hostId}
                pin={{ pinned: display.pinned.includes(host.hostId), toggle: () => display.toggle("pinned", host.hostId) }}
                host={host}
                isLast={index === visible.length - 1}
                disabled={host.readiness !== "ready"}
                onPress={() => choose(host.hostId)}
                selected={environmentId === host.hostId}
              />
            ))}
          </PickerSurface>
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

export function NewTaskBranchPickerRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: string; threadId: string }>) {
  return <HostBranchPicker {...route.params} />;
}

function HostBranchPicker(props: { environmentId: string; threadId: string }) {
  const controller = useSessionController(props);
  const navigation = useNavigation();
  const [query, setQuery] = useState("");
  const hostId = props.environmentId;
  const cwd = controller?.run.workingDirectory ?? null;
  const gt = useGT();
  const normalizedQuery = sanitizeNewRefName(query);
  const debouncedQuery = useDebouncedValue(normalizedQuery, BRANCH_SEARCH_DEBOUNCE_MS);
  const read = useCheckoutBranchList(hostId, cwd, debouncedQuery);
  const isSwitching = useListened(
    solus.git.changes,
    () => cwd !== null && solus.git.workOf(hostId, cwd) !== null,
  );
  const mayWriteGit = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.git.write"),
  );
  const rows = read.data?.refs ?? NO_BRANCHES;
  const base = controller?.run.worktreeBaseBranch;
  return (
    <BranchPickerScreen
      title={base ? gt("Base branch") : gt("Branch")}
      folderPath={cwd}
      branches={filterNewTaskBranches(rows, query)}
      selectedBranchName={
        base ?? controller?.checkoutBranch ?? rows.find((b) => b.current)?.name ?? null
      }
      query={query}
      onQueryChange={setQuery}
      loading={debouncedQuery !== normalizedQuery || (read.isPending && !read.data)}
      error={
        controller
          ? read.error && errorDisplayMessage(read.error, m)
          : gt("Session unavailable")
      }
      refreshing={read.isLoadingMore}
      hasMore={read.data?.nextCursor != null}
      onRefresh={read.refresh}
      onLoadMore={read.loadMore}
      selectionDisabled={
        isSwitching || !controller?.mayDrive || !controller.canChooseStart || !mayWriteGit
      }
      onSelect={async (branch) => {
        if (!controller?.canChooseStart || cwd === null) return;
        void Haptics.selectionAsync();
        if (base) controller.chooseWorktreeBase(branch.name);
        else {
          const release = navigation.addListener("beforeRemove", (event) => event.preventDefault());
          const result = await settle(() =>
            solus.git.switchBranch(
              sessionCheckout(controller, cwd),
              { name: branch.name, remoteOnly: branch.remoteOnly },
              { create: false },
            ),
          ).finally(release);
          if (!result.ok) {
            Dialog.alert(
              gt("Could not switch branch"),
              errorDisplayMessage(result.error, m) ?? String(result.error),
            );
            return;
          }
        }
        if (navigation.isFocused()) navigation.goBack();
      }}
    />
  );
}

export function NewTaskRepositoriesPickerRouteScreen({
  route,
}: StaticScreenProps<{ environmentId: string; threadId: string }>) {
  return <HostRepositoriesPicker {...route.params} />;
}

function HostRepositoriesPicker(props: { environmentId: string; threadId: string }) {
  const gt = useGT();
  const store = useSessionStore(props);
  return store ? (
    <DraftRepositoriesPicker store={store} />
  ) : (
    <EmptyState title={gt("Session unavailable")} detail={gt("Open the draft again.")} />
  );
}

function DraftRepositoriesPicker(props: { store: ConversationStore }) {
  const { choices, selection } = useDraftStart(props.store);
  return (
    <RepositoriesPickerScreen
      choices={choices.choices}
      selection={selection}
      onChange={(repositoryPaths) =>
        props.store.controller.chooseWorktreeRepositories(repositoryPaths)
      }
    />
  );
}

function RepositoriesPickerScreen(props: {
  readonly choices: ReadonlyArray<WorktreeRepositoryOption> | null;
  readonly selection: WorktreeRepositoryRunSelection;
  readonly onChange: (repositoryPaths: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { choices, selection } = props;
  const selected = new Set(selection.selected);
  const available = (choices ?? []).filter((choice) => choice.unavailable === undefined);
  const toggle = (repositoryPath: string) => {
    if (choices === null) return;
    void Haptics.selectionAsync();
    props.onChange(
      available.flatMap((choice) =>
        (choice.repositoryPath === repositoryPath) !== selected.has(choice.repositoryPath)
          ? [choice.repositoryPath]
          : [],
      ),
    );
  };
  const header =
    choices === null || choices.length === 0 ? null : (
      <View className="gap-3 pb-3">
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {selection.needsChoice
            ? gt("Choose the repositories this thread works on.")
            : gt("Each gets its own worktree on the thread's branch.")}
        </Text>
        <View className="flex-row gap-2">
          <Button
            label={gt("Select all")}
            size="compact"
            disabled={selected.size === available.length}
            onPress={() => props.onChange(available.map((choice) => choice.repositoryPath))}
          />
          <Button
            label={gt("Select none")}
            size="compact"
            disabled={!selection.needsChoice && selected.size === 0}
            onPress={() => props.onChange([])}
          />
        </View>
      </View>
    );
  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar title={gt("Repositories")} hideBottomBorder onBack={() => navigation.goBack()} />
      <ScreenContent>
        {choices === null || choices.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-3 px-4">
            {choices === null ? <AppActivityIndicator /> : null}
            <Text className="text-center text-sm text-foreground-muted">
              {choices === null
                ? gt("Loading repositories…")
                : gt("No other repositories")}
            </Text>
          </View>
        ) : (
          <LegendList
            renderScrollComponent={NativeScrollView}
            alwaysBounceVertical={false}
            automaticallyAdjustsScrollIndicatorInsets
            className="flex-1 bg-sheet android:bg-sheet-solid"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingBottom: Math.max(insets.bottom, 16) + 16,
              paddingHorizontal: 16,
              paddingTop: 16,
            }}
            data={choices}
            extraData={selection.selected}
            keyExtractor={(choice) => choice.repositoryPath}
            ListHeaderComponent={header}
            renderItem={({ item, index }) => (
              <SelectionRow
                icon="folder"
                role="checkbox"
                isFirst={index === 0}
                isLast={index === choices.length - 1}
                disabled={item.unavailable !== undefined}
                onPress={() => toggle(item.repositoryPath)}
                selected={selected.has(item.repositoryPath)}
                subtitle={
                  item.unavailable === "submodule"
                    ? gt("Submodule")
                    : item.unavailable === "no-commit"
                      ? gt("No commit")
                      : item.relativePath !== undefined && item.relativePath !== item.name
                        ? item.relativePath
                        : undefined
                }
                title={item.name}
              />
            )}
            showsVerticalScrollIndicator={false}
          />
        )}
      </ScreenContent>
    </View>
  );
}

export function BranchPickerScreen(props: {
  readonly title: string;
  readonly folderPath: string | null;
  readonly branches: readonly BranchRef[];
  readonly selectedBranchName: string | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refreshing: boolean;
  readonly hasMore: boolean;
  readonly onRefresh: () => void;
  readonly onLoadMore: () => void;
  readonly selectionDisabled?: boolean;
  readonly onSelect: (branch: BranchRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const search: AppBarSearch = {
    value: props.query,
    onChangeText: props.onQueryChange,
    placeholder: gt("Find a branch"),
    clearAccessibilityLabel: gt("Clear branch search"),
    mode: "inline",
    compactToolbar: true,
  };
  const searchToolbarInset = useSearchToolbarInset(search);
  const selectedBranchName =
    props.selectedBranchName ??
    props.branches.find((branch) => branch.current)?.name ??
    props.branches.find((branch) => branch.isDefault)?.name ??
    null;
  const branchListContentStyle = {
    paddingBottom: searchToolbarInset
      ? searchToolbarInset + 16
      : Platform.OS === "ios"
        ? 16
        : Math.max(insets.bottom, 16) + 16,
    paddingHorizontal: 16,
    paddingTop: 16,
  };

  const renderBranch = ({ item, index }: { readonly item: BranchRef; readonly index: number }) => (
    <SelectionRow
      icon="arrow.triangle.branch"
      disabled={props.selectionDisabled ?? false}
      isFirst={index === 0}
      isLast={index === props.branches.length - 1}
      onPress={() => props.onSelect(item)}
      selected={selectedBranchName === item.name}
      subtitle={branchBadgeLabel(item, props.folderPath, m)?.toUpperCase()}
      title={item.name}
    />
  );

  const branchContent =
    props.branches.length === 0 ? (
      <ScrollView
        className="flex-1 bg-sheet android:bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 16 }}
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
      >
        <View
          className="flex-1 items-center justify-center gap-3 px-4"
          style={{
            marginBottom: searchToolbarInset,
          }}
        >
          {props.loading ? <AppActivityIndicator /> : null}
          <Text className="text-center text-sm text-foreground-muted">
            {props.loading
              ? gt("Loading branches…")
              : props.error
                ? props.error
                : props.query
                  ? gt("No matching branches")
                  : gt("No branches available")}
          </Text>
          {!props.loading && props.error ? (
            <View className="self-center">
              <Button label={gt("Try again")} tone="secondary" onPress={props.onRefresh} />
            </View>
          ) : null}
        </View>
      </ScrollView>
    ) : (
      <LegendList
        renderScrollComponent={NativeScrollView}
        alwaysBounceVertical={false}
        automaticallyAdjustsScrollIndicatorInsets
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        className="flex-1 bg-sheet android:bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={branchListContentStyle}
        data={props.branches}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(branch) =>
          `${branch.remoteOnly ? "remote" : "local"}:${branch.name}:${branch.worktreePath ?? ""}`
        }
        ListFooterComponent={
          props.refreshing ? (
            <View className="items-center py-4">
              <AppActivityIndicator />
            </View>
          ) : null
        }
        onEndReached={props.hasMore ? props.onLoadMore : undefined}
        onEndReachedThreshold={0.35}
        renderItem={renderBranch}
        showsVerticalScrollIndicator={false}
      />
    );

  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar
        title={props.title}
        hideBottomBorder
        onBack={() => navigation.goBack()}
        search={search}
      />
      <ScreenContent>{branchContent}</ScreenContent>
    </View>
  );
}

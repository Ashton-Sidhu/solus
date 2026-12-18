import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { uuidv4 } from "../../lib/uuid";
import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { nextShownOrder, type ShownOrder } from "@solus-mobile/lib/client/state/threadSearch";
import {
  findSearchTokenRanges,
  foldSearchQuery,
  PALETTE_MESSAGE_LIMIT,
  rankMessageMatches,
  splitSearchText,
  threadRecentUse,
} from "@solus-mobile/lib/shared/paletteSearch";
import { searchMatchHintLabel } from "@solus-mobile/lib/shared/paletteSearchCopy";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text as NativeText,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from "react-native";

import { GestureHandlerRootView } from "react-native-gesture-handler";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RowPressable } from "../../components/ui/RowPressable";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { deriveBottomControlInsets } from "../../lib/reserved-regions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { T3KeyboardCommands } from "../../native/T3KeyboardCommands";
import { listActions } from "../threads/list-actions";
import { sessionReadAction } from "../threads/threadListV2";
import { solus } from "../../runtime";
import { useArchiveHosts } from "../archive/archived-sessions";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useCanShareWithGuest } from "../threads/useCanShareWithGuest";
import { useCanMoveSessionWorkspace } from "../threads/session-workspace";
import { useCanContinueOnHost, useContinueBlock } from "../threads/session-continuation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  filterCommandPaletteItems,
  nextPaletteIndex,
  noteSessionOpen,
  paletteSessions,
  sessionSearchSubject,
  type CommandPaletteItem,
  type CommandPaletteResult,
  type PaletteFolder,
} from "./commandPaletteItems";
import { useSessionSearch, type SessionSearchMatch } from "./session-search";
import {
  parseActiveThreadPath,
  SESSION_JUMP_COMMANDS,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";
import { threadJumpIndex } from "./threadKeyboardShortcuts";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

const PALETTE_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = [
  "commandPalette",
  "paletteDismiss",
  "paletteNext",
  "palettePrevious",
  ...SESSION_JUMP_COMMANDS,
];
const ROW_HEIGHT = 50;
const SECTION_LABEL_HEIGHT = 26;

const ACTION_ICONS: Record<string, AppSymbolName> = {
  newTask: "square.and.pencil",
  newThread: "square.and.pencil",
  addProject: "folder.badge.plus",
  moveSession: "folder",
  settings: "gearshape",
  appearance: "paintbrush",
  environments: "desktopcomputer",
  scheduledTasks: "workflow",
  usage: "waveform.path.ecg",
  archive: "archivebox",
  files: "doc.text",
  review: PullRequestGlyph.pullRequest,
  copyThreadReference: "link",
  toggleSessionRead: "envelope.badge",
};

function itemIcon(item: CommandPaletteItem): AppSymbolName {
  if (item.kind === "session") return "text.bubble";
  return ACTION_ICONS[item.key] ?? "ellipsis";
}

function readPaletteSessions() {
  return paletteSessions(solus.sessionList.rows());
}

function MessageMatchExcerpt(props: {
  readonly match: SessionSearchMatch;
  readonly query: string;
  readonly selected: boolean;
}) {
  const gt = useGT();
  const isUser = props.match.source === "user";
  return (
    <Text
      className={cn(
        "text-sm",
        props.selected ? "text-thread-selected-foreground-muted" : "text-foreground-muted",
      )}
      numberOfLines={1}
    >
      <Text
        className={cn(
          "text-sm font-t3-medium",
          props.selected
            ? "text-thread-selected-foreground"
            : isUser
              ? "text-foreground-secondary"
              : "text-adaptive-emerald-600-400",
        )}
      >
        {props.match.source === "issue" ? gt("Issue:") : props.match.source === "linkedPullRequest" ? gt("PR:") : isUser
          ? gt("You:", { $context: "label before a search snippet the user wrote" })
          : gt("Agent:", { $context: "label before a search snippet the agent wrote" })}{" "}
      </Text>
      {splitSearchText(
        props.match.snippet,
        findSearchTokenRanges(props.match.snippet, props.query),
      ).map((part) => (
        <Text
          className={cn(
            "text-sm",
            part.highlighted && "font-t3-bold",
            props.selected
              ? "text-thread-selected-foreground"
              : part.highlighted
                ? "text-foreground"
                : "text-foreground-muted",
          )}
          key={part.start}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

function PaletteRow(props: {
  readonly item: CommandPaletteResult;
  readonly index: number;
  readonly selected: boolean;
  readonly searchMatch?: SessionSearchMatch;
  readonly searchQuery: string;
  readonly onInteract: () => void;
  readonly onSelect: () => void;
}) {
  const foregroundClassName = props.selected
    ? "text-thread-selected-foreground"
    : "text-foreground";
  const mutedForegroundClassName = props.selected
    ? "text-thread-selected-foreground-muted"
    : "text-foreground-muted";
  const m = useMessages();
  return (
    <RowPressable
      accessibilityRole="button"
      interactionOpacity={props.selected ? 0 : 1}
      accessibilityState={{ selected: props.selected }}
      onPressIn={props.onInteract}
      onHoverIn={props.onInteract}
      onPress={props.onSelect}
      className={
        props.selected
          ? "mx-2 flex-row items-center gap-3 rounded-xl bg-thread-selected px-3"
          : "mx-2 flex-row items-center gap-3 rounded-xl px-3"
      }
      style={{ height: ROW_HEIGHT }}
    >
      <View className="w-7 items-center">
        {props.item.folder ? (
          <ProjectFavicon
            environmentId={props.item.folder.hostId}
            projectTitle={props.item.folder.title}
            size={20}
            workspaceRoot={props.item.folder.path}
          />
        ) : (
          <SymbolView
            name={itemIcon(props.item)}
            size={20}
            tintColorClassName={
              props.selected ? "accent-thread-selected-foreground" : "accent-icon"
            }
          />
        )}
      </View>
      <View className="flex-1">
        <View className="flex-row items-baseline gap-2">
          <Text numberOfLines={1} className={cn("shrink text-base", foregroundClassName)}>
            {props.item.titleRanges?.length
              ? splitSearchText(props.item.title, props.item.titleRanges).map((part) => (
                  <Text
                    key={part.start}
                    className={cn("text-base", part.highlighted && "font-t3-bold")}
                  >
                    {part.text}
                  </Text>
                ))
              : props.item.title}
          </Text>
          {
}
          {(props.searchMatch ||
            (props.item.matchHint &&
              props.item.matchHint.field !== "project" &&
              props.item.matchHint.field !== "environment")) &&
          props.item.detail ? (
            <Text
              numberOfLines={1}
              className={cn("max-w-[45%] shrink-0 text-sm", mutedForegroundClassName)}
            >
              {props.item.detail}
            </Text>
          ) : null}
        </View>
        {props.searchMatch ? (
          <MessageMatchExcerpt
            match={props.searchMatch}
            query={props.searchQuery}
            selected={props.selected}
          />
        ) : props.item.matchHint ? (
          <Text numberOfLines={1} className={cn("text-sm", mutedForegroundClassName)}>
            {searchMatchHintLabel(props.item.matchHint.field, m)}:{" "}
            {splitSearchText(props.item.matchHint.text, props.item.matchHint.ranges).map((part) => (
              <Text key={part.start} className={cn("text-sm", part.highlighted && "font-t3-bold")}>
                {part.text}
              </Text>
            ))}
          </Text>
        ) : props.item.detail ? (
          <Text numberOfLines={1} className={cn("text-sm", mutedForegroundClassName)}>
            {props.item.detail}
          </Text>
        ) : null}
      </View>
      {props.index < 9 ? (
        <NativeText
          className={cn("w-8 shrink-0 text-right text-sm tabular-nums", mutedForegroundClassName)}
        >
          ⌘{props.index + 1}
        </NativeText>
      ) : null}
    </RowPressable>
  );
}

export function CommandPalette(props: {
  readonly pathname: string;
  readonly onClose: () => void;
  readonly onCommand: (command: HardwareKeyboardCommand) => void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const selectTab = useSelectWorkspaceTab();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const caretColor = { light: "#000", dark: "#fff" }[themeAppearance];
  const selectDetail = useSelectWorkspaceDetail();
  const runCommand = props.onCommand;
  const hosts = useArchiveHosts();
  const folders = useListened(solus.threads.changes, solus.threads.folders);
  const sessions = useListened(solus.sessionList.changes, readPaletteSessions);
  const activeThreadRef = parseActiveThreadPath(props.pathname);
  const activeKey = activeThreadRef
    ? threadKey(activeThreadRef.environmentId, activeThreadRef.threadId)
    : "";
  const activeRow = useSessionRow(solus.sessionList, activeKey);
  const activeHostId = activeThreadRef?.environmentId ?? null;
  const activeFolderPath = activeRow?.placement.folderPath ?? null;
  const isActiveArchived = activeRow?.placement.archivedAt != null;
  const canMoveSession = useCanMoveSessionWorkspace(activeThreadRef?.environmentId ?? null, activeThreadRef?.threadId);
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const [selection, setSelection] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  const [visible, setVisible] = useState(true);
  const pendingAction = useRef<(() => void) | null>(null);
  const closing = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  const listRef = useRef<LegendListRef>(null);
  const { width, height } = useWindowDimensions();
  const bounds = deriveBottomControlInsets(useNativeLayoutMetrics());
  const searchHostIds = useMemo(
    () => hosts.filter((host) => host.isConnected).map((host) => host.hostId),
    [hosts],
  );
  const folderChoices = useMemo(() => {
    const choices: PaletteFolder[] = folders.map(({ hostId, folder }) => ({
      hostId,
      path: folder.path,
      title: folder.folderName,
    }));
    for (const host of hosts) {
      if (host.isConnected && !choices.some((folder) => folder.hostId === host.hostId)) {
        choices.push({ hostId: host.hostId, path: "~", title: "Home folder" });
      }
    }
    return choices;
  }, [folders, hosts]);
  const search = useSessionSearch(searchHostIds, query.startsWith(">") ? "" : query);
  const canShareWithGuest = useCanShareWithGuest(activeThreadRef?.environmentId ?? null, activeThreadRef?.threadId);
  const mayContinueOnHost = useCanContinueOnHost(activeThreadRef?.environmentId ?? null, activeThreadRef?.threadId);
  const continueBlock = useContinueBlock(
    activeThreadRef?.environmentId ?? "",
    activeThreadRef?.threadId ?? "",
    activeThreadRef !== null,
  );
  const canContinueOnHost = mayContinueOnHost && continueBlock === null;
  const contentMatchByKey = useMemo(
    () => new Map(search.matches.map((match) => [match.key, match])),
    [search.matches],
  );
  const items = useMemo(() => {
    const actions: CommandPaletteItem[] = [
      {
        key: "newTask",
        kind: "action",
        title: gt("New thread in…"),
        searchTerms: ["new task", "chat", "create", "project"],
        run: () => runCommand("newTask"),
      },
      {
        key: "addProject",
        kind: "action",
        title: gt("Add project"),
        searchTerms: ["folder", "clone", "repository", "git"],
        run: () => navigation.navigate("AddProject"),
      },
      {
        key: "settings",
        kind: "action",
        title: gt("Open settings"),
        searchTerms: ["preferences", "configuration"],
        run: () => selectTab("settings"),
      },
      {
        key: "appearance",
        kind: "action",
        title: gt("Appearance"),
        searchTerms: ["theme", "colors", "dark", "light"],
        run: () => openSettings(navigation, "SettingsAppearance"),
      },
      {
        key: "environments",
        kind: "action",
        title: gt("Manage environments"),
        searchTerms: ["connections", "server", "remote"],
        run: () => openSettings(navigation, "SettingsEnvironments"),
      },
      {
        key: "scheduledTasks",
        kind: "action",
        title: gt("Scheduled tasks"),
        searchTerms: ["schedule", "automations", "recurring"],
        run: () => openSettings(navigation, "SettingsScheduledTasks"),
      },
      {
        key: "usage",
        kind: "action",
        title: gt("Usage", { $context: "command, opens usage settings" }),
        searchTerms: ["limits", "accounts", "quota"],
        run: () => openSettings(navigation, "SettingsUsage"),
      },
      {
        key: "archive",
        kind: "action",
        title: gt("Archived threads"),
        searchTerms: ["restore", "history"],
        run: () => openSettings(navigation, "SettingsArchive"),
      },
    ];
    const hostLabels = new Map(hosts.map((host) => [host.hostId, host.label]));
    const folderByKey = new Map(
      folderChoices.map((folder) => [threadKey(folder.hostId, folder.path), folder]),
    );
    const startIn = (folder: PaletteFolder) =>
      selectDetail({
        name: "Thread",
        params: {
          draft: {
            requestId: uuidv4(),
            environmentId: folder.hostId,
            projectId: folder.path,
            title: folder.title,
          },
        },
      });
    const activeFolder =
      activeHostId !== null && activeFolderPath !== null
        ? folderByKey.get(threadKey(activeHostId, activeFolderPath))
        : undefined;
    if (activeFolder) {
      actions.unshift({
        key: "newThread",
        kind: "action",
        title: gt("New thread in {project}", { project: activeFolder.title }),
        searchTerms: ["new task", "chat", "create"],
        run: () => startIn(activeFolder),
      });
    }
    if (activeThreadRef) {
      const threadActions = [
        ["files", gt("Go to file"), ["open", "files", "browse", "search"]],
        ["review", gt("Review changes"), ["diff", "git", "pull request"]],
        ["copyThreadReference", gt("Copy PR link or thread"), ["reference", "clipboard"]],
      ] as const;
      actions.push(
        ...threadActions.map(([command, title, searchTerms]) => ({
          key: command,
          kind: "action" as const,
          title,
          searchTerms,
          run: () => runCommand(command),
        })),
      );
      const readAction = activeRow && /^\/threads\/[^/]+\/[^/]+\/?$/.test(props.pathname)
        ? sessionReadAction(activeRow, searchHostIds.includes(activeRow.hostId))
        : null;
      if (activeRow && readAction) {
        actions.push({
          key: "toggleSessionRead",
          kind: "action",
          title: readAction === "read" ? gt("Mark session read") : gt("Mark session unread"),
          searchTerms: ["toggle read unread"],
          run: () => void listActions.toggleRead(activeRow),
        });
      }
      if (canShareWithGuest) {
        actions.push({
          key: "shareWithGuest",
          kind: "action",
          title: gt("Share with guest"),
          searchTerms: ["share", "guest", "invite", "link", "teammate"],
          run: () => navigation.navigate("ThreadGuestShare", activeThreadRef),
        });
      }
      if (canMoveSession && !isActiveArchived) {
        actions.push({
          key: "moveSession",
          kind: "action",
          title: gt("Move to project…"),
          searchTerms: ["folder", "workspace", "recover", "no project"],
          run: () => navigation.navigate("ThreadWorkspace", activeThreadRef),
        });
      }
      if (canContinueOnHost) {
        actions.push({
          key: "continueOnHost",
          kind: "action",
          title: gt("Continue on another host"),
          searchTerms: ["continue", "host", "machine", "run on", "elsewhere"],
          run: () => navigation.navigate("NewTaskEnvironment", { continueOn: activeThreadRef }),
        });
      }
    }
    const folderItems: CommandPaletteItem[] = folderChoices.map((folder) => ({
      key: `folder:${threadKey(folder.hostId, folder.path)}`,
      kind: "folder",
      folder,
      title: folder.title,
      detail: gt("New thread · {environment}", {
        environment: hostLabels.get(folder.hostId) ?? folder.hostId,
      }),
      searchTerms: [folder.path, "new thread", "project"],
      run: () => startIn(folder),
    }));
    const sessionItems: CommandPaletteItem[] = sessions.map((session) => {
      const folder = folderByKey.get(threadKey(session.hostId, session.folderPath));
      return {
        key: session.key,
        kind: "session",
        title: session.title,
        detail: [folder?.title, session.hostLabel].filter(Boolean).join(" · "),
        searchTerms: [],
        sessionSearch: sessionSearchSubject(
          session,
          folder?.title ?? null,
          hosts.length > 1 ? session.hostLabel : null,
        ),
        ...(session.key === activeKey ? { secondary: true } : {}),
        run: () =>
          selectDetail({
            name: "Thread",
            params: { environmentId: session.hostId, threadId: session.sessionId },
          }),
      };
    });
    sessionItems.sort(
      (left, right) =>
        (right.sessionSearch ? threadRecentUse(right.sessionSearch) : 0) -
        (left.sessionSearch ? threadRecentUse(left.sessionSearch) : 0),
    );
    return [...actions, ...folderItems, ...sessionItems];
  }, [
    selectTab,
    activeFolderPath,
    activeHostId,
    activeKey,
    activeThreadRef,
    activeRow,
    props.pathname,
    searchHostIds,
    canMoveSession,
    canShareWithGuest,
    canContinueOnHost,
    folderChoices,
    hosts,
    isActiveArchived,
    navigation,
    runCommand,
    selectDetail,
    sessions,
    gt,
  ]);
  const rankedMessageKeys = useMemo(() => {
    const subjectByKey = new Map(
      items.flatMap((item) => (item.sessionSearch ? [[item.key, item.sessionSearch] as const] : [])),
    );
    return rankMessageMatches(
      search.matches.filter((match) => match.messageId !== null),
      (match) => subjectByKey.get(match.key),
      foldSearchQuery(query),
      now,
      { withoutTitleMatches: true },
    ).map((match) => match.key);
  }, [items, now, query, search.matches]);
  const [shownOrder, setShownOrder] = useState<ShownOrder | null>(null);
  const messageOrder = nextShownOrder(
    shownOrder,
    search.query,
    rankedMessageKeys,
    PALETTE_MESSAGE_LIMIT,
    { locked: interacted || search.isSettled },
  );
  if (messageOrder !== shownOrder) setShownOrder(messageOrder);
  const messageMatchKeys = useMemo(
    () => messageOrder.keys.slice(0, messageOrder.shown),
    [messageOrder.keys, messageOrder.shown],
  );
  const results = useMemo(() => {
    const linkedKeys = new Set(search.matches.filter((match) => match.messageId === null).map((match) => match.key));
    const ranked = filterCommandPaletteItems(items, query, messageMatchKeys, now, linkedKeys);
    return query.trim() ? ranked : ranked.filter((item) => item.key !== activeKey);
  }, [activeKey, items, messageMatchKeys, now, query, search.matches]);
  const runResult = (item: CommandPaletteResult) => {
    const match = item.fromMessages ? contentMatchByKey.get(item.key) : undefined;
    if (match?.messageId) {
      requestThreadMessageJump(
        scopedThreadKey(match.hostId, match.sessionId),
        match.messageId,
      );
    }
    if (item.kind === "session" && !item.secondary && query.trim() && !query.startsWith(">")) {
      noteSessionOpen(item.key, Date.now());
    }
    item.run();
  };
  const firstMessageIndex = results.findIndex((item) => item.fromMessages);
  const selectedIndex = Math.max(
    0,
    results.findIndex((item) => item.key === selection),
  );
  const selectedKey = results[selectedIndex]?.key;
  useEffect(() => {
    if (selectedIndex === 0) {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    } else if (selectedKey !== undefined) {
      listRef.current?.scrollToIndex({ index: selectedIndex, animated: false, viewPosition: 0.5 });
    }
  }, [selectedIndex, selectedKey]);

  const dismissed = useRef(false);
  const dismissFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleDismissed = () => {
    if (dismissFallback.current !== null) clearTimeout(dismissFallback.current);
    dismissFallback.current = null;
    if (dismissed.current) return;
    dismissed.current = true;
    props.onClose();
    pendingAction.current?.();
  };
  useEffect(
    () => () => {
      if (dismissFallback.current !== null) clearTimeout(dismissFallback.current);
    },
    [],
  );

  function close(item?: CommandPaletteResult) {
    if (closing.current) return;
    closing.current = true;
    if (item?.kind === "session") {
      const row = solus.sessionList.row(item.key);
      if (row) listActions.acknowledgeSelection(row);
    }
    pendingAction.current = item ? () => runResult(item) : null;
    setVisible(false);
    dismissFallback.current = setTimeout(handleDismissed, 400);
  }

  function onCommand(command: HardwareKeyboardCommand) {
    if (command === "commandPalette" || command === "paletteDismiss") {
      close();
    } else if (command === "paletteNext" || command === "palettePrevious") {
      setInteracted(true);
      setSelection(
        results[nextPaletteIndex(selectedIndex, command === "paletteNext" ? 1 : -1, results.length)]
          ?.key ?? null,
      );
    } else {
      const item = results[threadJumpIndex(command)];
      if (item) close(item);
    }
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onShow={() => inputRef.current?.focus()}
      onRequestClose={() => close()}
      onDismiss={handleDismissed}
    >
      <GestureHandlerRootView className="flex-1">
        <T3KeyboardCommands enabledCommands={PALETTE_COMMANDS} onCommand={onCommand}>
          <KeyboardAvoidingView
            behavior="padding"
            className="flex-1 items-center justify-center py-4"
            style={{ paddingLeft: 16 + bounds.left, paddingRight: 16 + bounds.right }}
          >
            <Pressable
              className="absolute inset-0 bg-backdrop"
              accessibilityLabel={gt("Close command palette")}
              onPress={() => close()}
            />
            <GlassSurface
              accessibilityViewIsModal
              className="bg-sheet"
              tintColorClassName="accent-sheet/20"
              fallbackColor={themeVariables["--color-sheet"]}
              style={{
                width: Math.min(600, width - 32 - bounds.left - bounds.right),
                height: Math.min(520, height - 80),
                borderRadius: 20,
              }}
            >
              <View className="px-3 pb-2.5 pt-3.5">
                <View className="h-[38px] flex-row items-center gap-1.5 pr-2.5 pl-[11px]">
                  <SymbolView
                    name="magnifyingglass"
                    size={15}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                  <TextInput
                    ref={inputRef}
                    accessibilityLabel={gt("Search commands, projects, and threads")}
                    placeholder={gt("Search commands, projects, and threads…")}
                    placeholderTextColorClassName="accent-placeholder"
                    cursorColor={caretColor}
                    selectionColor={Platform.select({ ios: caretColor })}
                    autoCorrect={false}
                    autoCapitalize="none"
                    clearButtonMode="while-editing"
                    className="h-[34px] flex-1 px-0 py-0 font-sans text-base text-foreground"
                    value={query}
                    onChangeText={(value) => {
                      setQuery(value);
                      setSelection(null);
                      setInteracted(false);
                      listRef.current?.scrollToOffset({ offset: 0, animated: false });
                    }}
                    returnKeyType="go"
                    submitBehavior="submit"
                    onSubmitEditing={() => {
                      const item = results[selectedIndex];
                      if (item) close(item);
                    }}
                  />
                </View>
              </View>
              <LegendList
                ref={listRef}
                data={results}
                extraData={{
                  selectedKey,
                  firstMessageIndex,
                  contentMatchByKey,
                  query: search.query,
                }}
                keyboardShouldPersistTaps="handled"
                keyExtractor={(item) => item.key}
                getFixedItemSize={(_, index) =>
                  ROW_HEIGHT + (index === firstMessageIndex ? SECTION_LABEL_HEIGHT : 0)
                }
                recycleItems
                contentContainerStyle={{ paddingBottom: 8 }}
                ListEmptyComponent={
                  <Text className="p-5 text-center text-foreground-muted">
                    {search.isPending
                      ? gt("Searching…")
                      : search.hasFailed
                        ? gt("Couldn't search messages")
                        : gt("No results")}
                  </Text>
                }
                ListFooterComponent={
                  results.length > 0 && search.isPending && !query.startsWith(">") ? (
                    <Text className="px-5 pt-2 text-xs text-foreground-muted">
                      <T>Searching messages…</T>
                    </Text>
                  ) : undefined
                }
                renderItem={({ item, index }) => (
                  <>
                    {index === firstMessageIndex ? (
                      <Text
                        className="px-5 pt-2 text-xs text-foreground-muted"
                        style={{ height: SECTION_LABEL_HEIGHT }}
                      >
                        <T>In messages</T>
                      </Text>
                    ) : null}
                    <PaletteRow
                      item={item}
                      index={index}
                      selected={item.key === selectedKey}
                      searchMatch={item.fromMessages || contentMatchByKey.get(item.key)?.messageId === null ? contentMatchByKey.get(item.key) : undefined}
                      searchQuery={search.query}
                      onInteract={() => setInteracted(true)}
                      onSelect={() => close(item)}
                    />
                  </>
                )}
              />
            </GlassSurface>
          </KeyboardAvoidingView>
        </T3KeyboardCommands>
      </GestureHandlerRootView>
    </Modal>
  );
}

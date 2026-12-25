import { balanceNewTask, newTaskCheckouts, newTaskWithProvider } from "./balance-new-task";
import { prepareDraftCheckout, type DraftAttachmentSource } from "./draft-checkout";
import { isChat, NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { exactNameMatchesFirst } from "@solus/client-core/exact-name-match";
import { hostPathBaseName, sameHostPath } from "@solus/contracts/host-path";
import { solus } from "../../runtime";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { projectPickerRows, type ProjectPickerRow, type DraftProjectContext } from "./project-picker";
import { isDraftThreadRoute, type NewTaskDraftRouteParams } from "./thread-route-state";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { T, useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { AppBar } from "../../components/ui/AppBar";
import {
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import {
  createNewTaskDraft,
  isNewTaskDraftKey,
  retargetNewTaskDraft,
  retargetSavedNewTaskDraft,
} from "./composer-drafts";

import { useIncomingShare } from "../sharing/IncomingShareProvider";
import { deriveProjectEmptyState } from "./new-task-project-selection";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NewTaskProjectRows } from "./NewTaskProjectRows";
import { folderChoices, hostRows, hostsState, projectSetup } from "../layout/workspace/host-stores";

type NewTaskRouteParams = {
  readonly source?: DraftAttachmentSource;
  readonly environmentId?: string;
  readonly currentProject?: DraftProjectContext;
  readonly incomingShareId?: string | string[];
  readonly draftId?: string | string[];
  readonly prompt?: string | string[];
  readonly repo?: string | string[];
  readonly pr?: string | string[];
  readonly provider?: string | string[];
  readonly model?: string | string[];
};

interface FolderTarget {
  readonly hostId: string;
  readonly path: string;
  readonly fromList: boolean;
}

function NewTaskHeader(props: {
  readonly title: string;
  readonly subtitle: string | null;
  readonly searchText: string;
  readonly onSearchTextChange: (text: string) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.getParent()?.goBack();
  };
  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle ?? undefined}
        hideBottomBorder
        onBack={goBack}
        search={{
          value: props.searchText,
          onChangeText: props.onSearchTextChange,
          placeholder: gt("Search projects"),
        }}
      />
    </>
  );
}

export function NewTaskRouteScreen({ route }: StaticScreenProps<NewTaskRouteParams | undefined>) {
  const gt = useGT();
  const m = useMessages();
  const hostFilter = route.params?.environmentId;
  const current = route.params?.currentProject;
  const hostsSummary = useListened(hostsState.changes, hostsState.summary);
  const allHosts = useListened(hostRows.changes, hostRows.rows);
  const choices = useListened(folderChoices.changes, folderChoices.choices);
  const [searchText, setSearchText] = useState("");

  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { getShare, releaseShareReservation } = useIncomingShare();
  const routeShareId = Array.isArray(route.params?.incomingShareId)
    ? route.params.incomingShareId[0]
    : route.params?.incomingShareId;
  const incomingShare = routeShareId ? getShare(routeShareId) : null;
  const routeDraftId = Array.isArray(route.params?.draftId)
    ? route.params.draftId[0]
    : route.params?.draftId;
  const incomingShareSubtitle = incomingShare
    ? incomingShare.attachments.length === 0
      ? gt("Choose a project for what you shared")
      : incomingShare.attachments.length === 1
        ? incomingShare.attachments[0]?.type === "image"
          ? gt("Choose a project for the image you shared")
          : gt("Choose a project for the file you shared")
        : incomingShare.attachments.every((attachment) => attachment.type === "image")
          ? gt("{count, plural, other {Choose a project for the {count} images you shared}}", {
              count: incomingShare.attachments.length,
            })
          : gt("{count, plural, other {Choose a project for the {count} files you shared}}", {
              count: incomingShare.attachments.length,
            })
    : null;
  const screenTitle = incomingShare ? gt("Start a task") : gt("Choose project");
  const projectEmptyState = deriveProjectEmptyState(hostsSummary, m);
  const resumedDestinationKeyRef = useRef<string | null>(null);
  const shareDestination = incomingShare?.destination;
  const reservedDestination = useListened(folderChoices.changes, () =>
    shareDestination
      ? (folderChoices.choice(shareDestination.environmentId, shareDestination.projectId) ?? null)
      : null,
  );

  const solusProjects = useListened(solus.projects.changes, () => solus.projects.projects());
  const pinnedIds = useListened(solus.personal.changes, () => solus.personal.current().pinnedProjectIds);
  const organizationId = useListened(solus.account.changes, () => solus.account.organizationId);
  useEffect(projectSetup.watchHosts, []);
  const setupHosts = useListened(projectSetup.changes, projectSetup.hosts);
  const scratchHosts = hostFilter ? allHosts.filter((host) => host.hostId === hostFilter) : allHosts;
  const readyScratchHosts = scratchHosts.filter((host) => host.readiness === "ready");
  const preferredHostId = hostFilter ?? current?.hostId ??
    readyScratchHosts[0]?.hostId ?? null;
  const directoryHost = readyScratchHosts.find((host) => solus.connections.may(host.hostId, "host.use"));
  const { data: directory, error: directoryError } = useHostQuery(
    projectSetup.sharedDirectory,
    organizationId && directoryHost
      ? projectSetup.sharedDirectory.key(directoryHost.hostId, organizationId)
      : null,
  );
  const shared = directory?.organizationId === organizationId ? directory?.projects : undefined;
  const options = useMemo(() => projectPickerRows(
    solusProjects, choices, solus.projects.hosts(),
    pinnedIds, shared ?? [], preferredHostId, current, hostFilter,
  ), [solusProjects, choices, allHosts, pinnedIds, shared, preferredHostId, current, hostFilter]);
  const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => {
    if (!words.length) return true;
    const label = text.toLowerCase();
    return words.every((word) => label.includes(word));
  };
  const projectRows = exactNameMatchesFirst(
    options.filter((row) => matches(row.searchText)),
    searchText,
    (row) => [row.name, row.target ? hostPathBaseName(row.target.path) : ""],
  );
  const canClearProject = current?.solusProjectId && (!hostFilter || current.hostId === hostFilter) &&
    readyScratchHosts.some((host) => host.hostId === current.hostId) && matches(gt("No project"));
  const hasProjectRows = projectRows.length > 0 || canClearProject;
  const scratchCandidates = readyScratchHosts.length > 0 ? readyScratchHosts : scratchHosts;
  const scratchHostId = reservedDestination
    ? null
    : ((scratchCandidates.find((host) => host.hostId === preferredHostId) ?? scratchCandidates[0])
        ?.hostId ?? null);
  const canStartScratch = scratchHostId !== null && readyScratchHosts.length > 0;
  const newHost = setupHosts.find((host) => host.hostId === preferredHostId && host.projectsRoot && host.readiness === "ready")
    ?? setupHosts.find((host) => !hostFilter && host.projectsRoot && host.readiness === "ready");
  const showNew = newHost && matches(gt("New project") + " create");
  const showOpen = readyScratchHosts.length > 0 && matches(gt("Open project") + " folder clone");
  const showChat = scratchHostId !== null && !isChat(current?.path) && matches(gt("Switch to chat") + " " + gt("No project"));
  const hasVisibleRows = hasProjectRows || showNew || showOpen || showChat;
  const pendingSelection = useRef<AbortController | null>(null);
  const cancelPendingSelection = useCallback(() => {
    pendingSelection.current?.abort();
    pendingSelection.current = null;
  }, []);
  useFocusEffect(useCallback(() => cancelPendingSelection, [cancelPendingSelection]));

  async function selectFolder(
    folder: FolderTarget,
    signal: AbortSignal,
    solusProjectId?: string | null,
  ): Promise<void> {
    if (incomingShare?.destination && !reservedDestination) {
      try {
        await releaseShareReservation(incomingShare.id, incomingShare.destination);
      } catch (error) {
        if (signal.aborted) return;
        Dialog.alert(
          gt("Could not change project"),
          errorDisplayMessage(error, m) ??
            gt("The shared content reservation could not be updated."),
        );
        return;
      }
      if (signal.aborted) return;
    }
    const folderTarget = { environmentId: folder.hostId, projectId: folder.path };
    const target = solusProjectId === undefined ? folderTarget : { ...folderTarget, solusProjectId };
    const root = navigation.getState()?.routeNames.includes("NewTaskProject")
      ? navigation
      : navigation.getParent();
    const rootState = root?.getState();
    const threadRoute = rootState?.routes[rootState.index - 1];
    if (routeDraftId === undefined && solusProjectId === undefined && folder.fromList && threadRoute && isDraftThreadRoute(threadRoute)) {
      // SAFETY: isDraftThreadRoute checked the Thread route and its draft above.
      const openDraft = (threadRoute.params as { draft: NewTaskDraftRouteParams }).draft;
      const openDraftId = Array.isArray(openDraft.draftId) ? openDraft.draftId[0] : openDraft.draftId;
      const draftId = openDraftId !== undefined && isNewTaskDraftKey(openDraftId) ? openDraftId : undefined;
      if (draftId !== undefined) retargetNewTaskDraft(draftId, folderTarget);
      selectDetail({ name: "Thread", params: { draft: { ...folderTarget, draftId } } });
      return;
    }
    if (route.params?.source && routeDraftId) {
      try {
        const threadId = prepareDraftCheckout(route.params.source, folder.hostId, folder.path);
        retargetNewTaskDraft(routeDraftId, target);
        selectDetail({
          name: "Thread",
          params: { threadId, draft: { ...folderTarget, draftId: routeDraftId } },
        });
      } catch (error) {
        Dialog.alert(gt("Could not change project"), String(error));
      }
      return;
    }
    const retargeted =
      routeDraftId === undefined
        ? false
        : retargetSavedNewTaskDraft(routeDraftId, target, signal);
    if (signal.aborted) return;
    const draftId = retargeted ? routeDraftId : solusProjectId !== undefined ? createNewTaskDraft(target) : undefined;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          ...folderTarget,
          draftId,
          incomingShareId: incomingShare?.id,
        },
      },
    });
  }

  const canBalanceNewTask = !hostFilter && !routeDraftId && !current;

  function chooseRow({ hostId, path, projectId }: NonNullable<ProjectPickerRow["target"]>) {
    if (!solus.connections.may(hostId, "host.use") || hostRows.row(hostId)?.readiness !== "ready") {
      Dialog.alert(gt("Could not change project"), gt("Host unavailable"));
      return;
    }
    if (projectId && !solus.projects.projectsOfFolder(hostId, path).some((project) => project.id === projectId)) {
      Dialog.alert(gt("Could not change project"), gt("Project unavailable"));
      return;
    }
    const sameFolder = current?.hostId === hostId && sameHostPath(current.path, path);
    startSelection(
      { hostId, path, fromList: !projectId },
      projectId ?? (sameFolder && current.solusProjectId !== null ? null : undefined),
    );
  }

  function startSelection(folder: FolderTarget, solusProjectId?: string | null) {
    cancelPendingSelection();
    const request = new AbortController();
    pendingSelection.current = request;
    void selectFolder(folder, request.signal, solusProjectId).finally(() => {
      if (pendingSelection.current === request) pendingSelection.current = null;
    });
  }

  async function startScratch(): Promise<void> {
    if (!canStartScratch || scratchHostId === null || pendingSelection.current) return;
    let hostId = scratchHostId;
    const request = new AbortController();
    pendingSelection.current = request;
    try {
      if (canBalanceNewTask && solus.personal.current().hostBalancing.enabled) {
        const chosen = await balanceNewTask(scratchHosts);
        if (request.signal.aborted) return;
        if (!chosen) {
          Dialog.alert(gt("No environment is available for automatic selection."));
          return;
        }
        hostId = chosen.hostId;
      } else if (canBalanceNewTask) {
        hostId = (await newTaskWithProvider(newTaskCheckouts(hostId, NEW_CHAT_DIRECTORY)))?.hostId ?? hostId;
      }
      if (request.signal.aborted) return;
      await selectFolder({ hostId, path: NEW_CHAT_DIRECTORY, fromList: true }, request.signal);
    } catch (error) {
      if (!request.signal.aborted)
        Dialog.alert(
          gt("Could not start without a project"),
          errorDisplayMessage(error, m) ?? String(error),
        );
    } finally {
      if (pendingSelection.current === request) pendingSelection.current = null;
    }
  }

  useEffect(() => {
    const destination = incomingShare?.destination;
    if (!destination) {
      resumedDestinationKeyRef.current = null;
      return;
    }
    if (!isFocused) {
      resumedDestinationKeyRef.current = null;
      return;
    }
    const destinationKey = `${incomingShare.id}:${destination.environmentId}:${destination.projectId}`;
    if (resumedDestinationKeyRef.current === destinationKey) {
      return;
    }
    if (!reservedDestination) {
      return;
    }
    resumedDestinationKeyRef.current = destinationKey;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          environmentId: reservedDestination.hostId,
          projectId: reservedDestination.folder.path,
          title: reservedDestination.folder.folderName,
          incomingShareId: incomingShare.id,
        },
      },
    });
  }, [incomingShare, isFocused, reservedDestination, selectDetail]);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <NewTaskHeader
        title={screenTitle}
        subtitle={incomingShareSubtitle}
        searchText={searchText}
        onSearchTextChange={setSearchText}
      />

      <ScreenContent>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          className="flex-1"
          contentContainerStyle={{
            gap: Platform.OS === "android" ? 8 : 12,
            paddingBottom: Math.max(insets.bottom, 18) + 18,
            paddingHorizontal: Platform.OS === "android" ? 16 : 20,
            paddingTop: Platform.OS === "android" ? 16 : 8,
            ...(Platform.OS === "android" && !hasVisibleRows
              ? { flexGrow: 1, justifyContent: "center" as const }
              : {}),
          }}
        >
          {directoryError || directory?.error ? (
            <Text className="px-4 text-sm text-foreground-muted">
              <T>Could not load shared projects.</T>
            </Text>
          ) : null}
          {hasProjectRows ? (
            <NewTaskProjectRows
              rows={projectRows}
              disabled={reservedDestination !== null}
              onChoose={chooseRow}
              onClear={canClearProject && current
                ? () => startSelection({ hostId: current.hostId, path: current.path, fromList: false }, null)
                : undefined}
            />
          ) : null}
          {showNew || showOpen || showChat ? (
            <View className={Platform.OS === "android"
              ? "overflow-hidden rounded-[28px] bg-grouped-card"
              : "overflow-hidden rounded-[24px] bg-grouped-card"}>
              {showNew && newHost ? (
                <NavigationRow
                  className="min-h-12 gap-3 bg-grouped-card"
                  title={gt("New project")}
                  leading={<SymbolView name="plus" size={20} tintColorClassName="accent-icon-muted" />}
                  disabled={reservedDestination !== null}
                  onPress={() => navigation.dispatch(StackActions.push("AddProjectNew", { environmentId: newHost.hostId }))}
                />
              ) : null}
              {showOpen ? (
                <NavigationRow
                  className="min-h-12 gap-3 bg-grouped-card"
                  title={gt("Open project")}
                  leading={<SymbolView name="folder" size={20} tintColorClassName="accent-icon-muted" />}
                  disabled={reservedDestination !== null}
                  onPress={() => navigation.dispatch(StackActions.push("AddProject", { environmentId: scratchHostId }))}
                />
              ) : null}
              {showChat ? (
                <NavigationRow
                  className="min-h-12 gap-3 bg-grouped-card"
                  title={gt("Switch to chat")}
                  leading={<SymbolView name="text.bubble" size={20} tintColorClassName="accent-icon-muted" />}
                  disabled={!canStartScratch}
                  onPress={() => void startScratch()}
                  trailing={null}
                />
              ) : null}
            </View>
          ) : null}
          {!options.length && !hasProjectRows && !readyScratchHosts.length ? (
            <View
              collapsable={false}
              className={cn(
                "items-center gap-3 px-6 py-8",
                Platform.OS !== "android" && "rounded-[24px] bg-grouped-card",
              )}
            >
              {projectEmptyState.loading ? (
                <AppActivityIndicator colorClassName="accent-icon-muted" />
              ) : null}
              <Text className="text-center text-lg font-t3-bold text-foreground">
                {projectEmptyState.title}
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                {projectEmptyState.detail}
              </Text>
              {!hostsSummary.hasReadyHost && !projectEmptyState.loading ? (
                <Button
                  label={gt("Add environment")}
                  tone="primary"
                  onPress={() => navigation.navigate("ConnectionsNew")}
                />
              ) : null}
            </View>
          ) : !hasVisibleRows ? (
            <View className="items-center gap-2 px-6 py-8">
              <Text className="text-center text-lg font-t3-bold text-foreground">
                <T>No matching projects</T>
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                <T>Try a different name or folder path.</T>
              </Text>
            </View>
          ) : null}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

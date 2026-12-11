import { balanceNewTask } from "./balance-new-task";
import { prepareDraftCheckout, type DraftAttachmentSource } from "./draft-checkout";
import { NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { sameHostPath } from "@solus/contracts/host-path";
import { solus } from "../../runtime";
import { useListened } from "@solus-mobile/app/app-context";
import type { SolusFolderShell } from "@solus-mobile/features/threads/thread-directory";
import { projectPickerDestinations, type DraftProjectContext } from "./project-picker";
import { isDraftThreadRoute, type NewTaskDraftRouteParams } from "./thread-route-state";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { T, useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { AppBar } from "../../components/ui/AppBar";
import {
  CommonActions,
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import {
  createNewTaskDraft,
  isNewTaskDraftKey,
  retargetNewTaskDraft,
  retargetSavedNewTaskDraft,
} from "./composer-drafts";

import { useIncomingShare } from "../sharing/IncomingShareProvider";
import {
  deriveProjectEmptyState,
  newTaskFolderRows,
  searchNewTaskFolderRows,
} from "./new-task-project-selection";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NewTaskProjectRows } from "./NewTaskProjectRows";
import { folderChoices, hostRows, hostsState } from "../layout/workspace/host-stores";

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
  readonly canAddProject: boolean;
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
        actions={
          props.canAddProject
            ? [
                {
                  accessibilityLabel: gt("Add project"),
                  icon: "plus",
                  onPress: () => navigation.dispatch(StackActions.push("AddProject")),
                },
              ]
            : []
        }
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
  const folderRows = useMemo(() => newTaskFolderRows(choices, hostFilter), [choices, hostFilter]);
  const visibleFolderRows = searchNewTaskFolderRows(folderRows, searchText);
  const resumedDestinationKeyRef = useRef<string | null>(null);
  const shareDestination = incomingShare?.destination;
  const reservedDestination = useListened(folderChoices.changes, () =>
    shareDestination
      ? (folderChoices.choice(shareDestination.environmentId, shareDestination.projectId) ?? null)
      : null,
  );

  const solusProjects = useListened(solus.projects.changes, () => solus.projects.projects());
  const hosts = solus.projects.hosts().filter((host) => !hostFilter || host.hostId === hostFilter);
  const scratchHosts = hostFilter ? allHosts.filter((host) => host.hostId === hostFilter) : allHosts;
  const readyScratchHosts = scratchHosts.filter((host) => host.readiness === "ready");
  const preferredHostId = hostFilter ?? current?.hostId ??
    readyScratchHosts[0]?.hostId ?? null;
  const query = searchText.trim().toLowerCase();
  const projectOptions = solusProjects.flatMap((project) => {
    const destinations = projectPickerDestinations(project, hosts, current);
    if (hostFilter && destinations.length === 0) return [];
    return [{ project, destinations }];
  });
  const projectRows = projectOptions.filter(({ project, destinations }) =>
    project.name.toLowerCase().includes(query) || destinations.some((host) =>
      host.label.toLowerCase().includes(query) ||
      host.roots.some(({ path }) => path.toLowerCase().includes(query)),
    ),
  );
  const canClearProject = current && (!hostFilter || current.hostId === hostFilter) &&
    hosts.some((host) => host.hostId === current.hostId && host.isReady) &&
    (current.solusProjectId !== null || solus.projects.projectsOfFolder(current.hostId, current.path).length > 1) &&
    gt("Only this folder").toLowerCase().includes(query);
  const hasProjectRows = projectRows.length > 0 || canClearProject;
  const hasVisibleRows = visibleFolderRows.length > 0 || hasProjectRows;
  const scratchCandidates = readyScratchHosts.length > 0 ? readyScratchHosts : scratchHosts;
  const scratchHostId = reservedDestination
    ? null
    : ((scratchCandidates.find((host) => host.hostId === preferredHostId) ?? scratchCandidates[0])
        ?.hostId ?? null);
  const canStartScratch = scratchHostId !== null && readyScratchHosts.length > 0;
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
    if (routeDraftId === undefined && solusProjectId === undefined && folder.fromList && isDraftThreadRoute(threadRoute)) {
      const openDraft = (threadRoute?.params as { draft?: NewTaskDraftRouteParams } | undefined)?.draft;
      const openDraftId = Array.isArray(openDraft?.draftId) ? openDraft.draftId[0] : openDraft?.draftId;
      const draftId = openDraftId !== undefined && isNewTaskDraftKey(openDraftId) ? openDraftId : undefined;
      if (draftId !== undefined) retargetNewTaskDraft(draftId, folderTarget);
      if (root && threadRoute?.key)
        root.dispatch({
          ...CommonActions.setParams({
            draft: { ...folderTarget, ...(draftId !== undefined && { draftId }) },
          }),
          source: threadRoute.key,
        });
      root?.goBack();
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

  function chooseFolder(choice: SolusFolderShell): void {
    const sameFolder = current?.hostId === choice.hostId && sameHostPath(current.path, choice.folder.path);
    startSelection(
      { hostId: choice.hostId, path: choice.folder.path, fromList: true },
      sameFolder && current.solusProjectId !== null ? null : undefined,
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

  function chooseSolusProject(solusProjectId: string, hostId: string, path?: string) {
    if (hostFilter && hostFilter !== hostId) return;
    const project = solus.projects.projectOf(solusProjectId);
    const destination = project && projectPickerDestinations(project, solus.projects.hosts(), current)
      .find((host) => host.hostId === hostId && host.isReady);
    if (!destination) return;
    const folder = path === undefined ? destination.path : destination.roots.find((root) => root.path === path)?.path;
    if (folder) startSelection({ hostId, path: folder, fromList: false }, solusProjectId);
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
        canAddProject={hostsSummary.hasReadyHost}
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
          {scratchHostId !== null && (folderRows.length > 0 || projectOptions.length > 0) ? (
            Platform.OS === "android" ? (
              <View collapsable={false} className="overflow-hidden rounded-[28px] bg-grouped-card">
                <NavigationRow
                  className="bg-grouped-card"
                  title={gt("No project")}
                  subtitle={gt("Start a task without a project")}
                  disabled={!canStartScratch}
                  onPress={() => void startScratch()}
                  leading={
                    <SymbolView
                      name="text.bubble"
                      size={22}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  }
                />
              </View>
            ) : (
              <View collapsable={false} className="overflow-hidden rounded-[24px] bg-grouped-card">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("No project")}
                  disabled={!canStartScratch}
                  onPress={() => void startScratch()}
                  className={cn(
                    "flex-row items-center gap-3 bg-grouped-card px-4 py-3.5",
                    !canStartScratch && "opacity-45",
                  )}
                >
                  <View className="h-7 w-7 items-center justify-center">
                    <SymbolView
                      name="text.bubble"
                      size={18}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-base font-t3-bold leading-snug">
                      <T>No project</T>
                    </Text>
                    <Text className="text-xs leading-snug text-foreground-muted" numberOfLines={1}>
                      <T>Start a task without a project</T>
                    </Text>
                  </View>
                  <SymbolView
                    name="chevron.right"
                    size={14}
                    tintColorClassName="accent-chevron"
                    type="monochrome"
                  />
                </Pressable>
              </View>
            )
          ) : null}
          {hasProjectRows ? (
            <NewTaskProjectRows
              rows={projectRows}
              preferredHostId={preferredHostId}
              currentProjectId={current?.solusProjectId ?? null}
              disabled={reservedDestination !== null}
              onChoose={chooseSolusProject}
              onClear={canClearProject && current
                ? () => startSelection({ hostId: current.hostId, path: current.path, fromList: false }, null)
                : undefined}
            />
          ) : null}
          {folderRows.length === 0 && projectOptions.length === 0 && !hasProjectRows ? (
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
              {Platform.OS === "android" ? (
                <>
                  <View>
                    <Button
                      label={
                        hostsSummary.hasReadyHost
                          ? gt("Add new project")
                          : gt("Add environment")
                      }
                      tone="primary"
                      onPress={() =>
                        hostsSummary.hasReadyHost
                          ? navigation.dispatch(StackActions.push("AddProject"))
                          : navigation.navigate("ConnectionsNew")
                      }
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt("Start without a project")}
                        tone="secondary"
                        onPress={() => void startScratch()}
                      />
                    </View>
                  ) : null}
                </>
              ) : !hostsSummary.hasReadyHost ? (
                <View className="mt-1">
                  <Button
                    label={gt("Add environment")}
                    tone="primary"
                    onPress={() => navigation.navigate("ConnectionsNew")}
                  />
                </View>
              ) : (
                <>
                  <View className="mt-1">
                    <Button
                      label={gt("Add new project")}
                      tone="primary"
                      onPress={() => navigation.dispatch(StackActions.push("AddProject"))}
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt("Start without a project")}
                        tone="secondary"
                        onPress={() => void startScratch()}
                      />
                    </View>
                  ) : null}
                </>
              )}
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
          ) : visibleFolderRows.length > 0 ? (
            <View
              collapsable={false}
              className={
                Platform.OS === "android"
                  ? "overflow-hidden rounded-[28px] bg-grouped-card"
                  : "overflow-hidden rounded-[24px] bg-grouped-card"
              }
            >
              {visibleFolderRows.map((choice, index) => {
                const { folder } = choice;
                if (Platform.OS === "android") {
                  return (
                    <NavigationRow
                      className="bg-grouped-card"
                      key={choice.key}
                      title={folder.folderName}
                      subtitle={folder.path}
                      subtitleNumberOfLines={1}
                      subtitleEllipsizeMode="middle"
                      disabled={reservedDestination !== null}
                      onPress={() => chooseFolder(choice)}
                      leading={
                        <ProjectFavicon
                          environmentId={choice.hostId}
                          size={24}
                          projectTitle={folder.folderName}
                          workspaceRoot={folder.path}
                        />
                      }
                    />
                  );
                }
                return (
                  <View
                    key={choice.key}
                    className={cn(index > 0 && "border-t border-border-subtle")}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={folder.folderName}
                      disabled={reservedDestination !== null}
                      onPress={() => chooseFolder(choice)}
                      className="flex-row items-center gap-3 bg-grouped-card px-4 py-3.5"
                    >
                      <View className="h-7 w-7 items-center justify-center">
                        <ProjectFavicon
                          environmentId={choice.hostId}
                          size={20}
                          projectTitle={folder.folderName}
                          workspaceRoot={folder.path}
                        />
                      </View>
                      <View className="min-w-0 flex-1">
                        <Text className={cn("text-base leading-snug", "font-t3-bold")}>
                          {folder.folderName}
                        </Text>
                        <Text
                          className="text-xs leading-snug text-foreground-muted"
                          ellipsizeMode="middle"
                          numberOfLines={1}
                        >
                          {folder.path}
                        </Text>
                      </View>
                      <SymbolView
                        name="chevron.right"
                        size={14}
                        tintColorClassName="accent-chevron"
                        type="monochrome"
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

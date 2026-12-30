import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { projectIconSourceOf } from "@solus/client-core/project-icon";
import { searchDestinations, workspaceDestinations } from "@solus/client-core/project-destination-search";
import type { SessionWorkspaceState } from "@solus/contracts/session-workspace";
import { useListened } from "@solus-mobile/app/app-context";
import { isHomeFolder } from "@solus-mobile/features/workspace/folder-choices";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useGT } from "gt-react-native";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { solus } from "../../runtime";
import { NewTaskProjectRows } from "./NewTaskProjectRows";
import { folderUseTimes, projectLastUsed, type ProjectPickerRow } from "./project-picker";
import { moveSessionWorkspace, useSessionWorkspace } from "./session-workspace";
import { folderChoices } from "../layout/workspace/host-stores";

type WorkspaceTarget = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly recovery?: boolean;
  readonly scratch?: boolean;
};

export function MissingWorkspaceCard({ target, path, checking, busy, check }: {
  target: WorkspaceTarget;
  path: string;
  checking: boolean;
  busy: boolean;
  check: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View className="mb-2 gap-2 rounded-2xl border border-warning-border bg-warning p-3">
      <Text accessibilityRole="alert" className="font-t3-medium text-warning-foreground">
        {gt("Workspace folder missing")}
      </Text>
      <Text className="font-mono text-xs text-warning-foreground">{path}</Text>
      <Button label={gt("Choose replacement folder")} disabled={busy || checking}
        onPress={() => navigation.navigate("ThreadWorkspace", { ...target, recovery: true })} />
      <Button label={gt("Continue without project")} disabled={busy || checking}
        onPress={() => navigation.navigate("ThreadWorkspace", { ...target, recovery: true, scratch: true })} />
      <Button label={checking ? gt("Checking…") : gt("Check again")} disabled={checking} tone="text" onPress={check} />
    </View>
  );
}

function WorkspaceSummary({ workspace, recovery, scratch }: {
  workspace: SessionWorkspaceState | null;
  recovery?: boolean;
  scratch?: boolean;
}) {
  const gt = useGT();
  return (
    <>
      <Text className="text-sm text-foreground-secondary">
        {scratch ? gt("This session will continue in an empty folder. Its conversation stays here.") :
          gt("The conversation stays with this session. Files stay in their current folder.")}
      </Text>
      {workspace ? (
        <View className="gap-1">
          <Text className="font-t3-medium">{gt("Current folder")}</Text>
          <Text className="font-mono text-xs text-foreground-secondary">{workspace.cwd}</Text>
        </View>
      ) : null}
      {workspace?.busy ? <Text>{gt("Wait for running and queued work to finish.")}</Text> : null}
      {recovery && workspace && !workspace.missing
        ? <Text>{gt("The workspace folder is available again.")}</Text> : null}
    </>
  );
}

function useDestinationRows({ environmentId, scratch }: WorkspaceTarget, workspace: SessionWorkspaceState | null, query: string): ProjectPickerRow[] {
  const projects = useListened(solus.projects.changes, () => solus.projects.projects());
  const choices = useListened(folderChoices.changes, folderChoices.choices);
  const pinnedIds = useListened(solus.personal.changes, () => solus.personal.current().pinnedProjectIds);
  const destinations = useMemo(() => {
    if (!workspace || scratch) return [];
    const usedAt = folderUseTimes(choices);
    return workspaceDestinations({
      projects: projects.map((project) => ({ ...project, id: project.details?.sharedProjectId ?? project.id })),
      folders: choices.filter((choice) => choice.hostId === environmentId && !isHomeFolder(choice)).map((choice) => choice.folder),
      hostId: environmentId,
      cwd: workspace.cwd,
      pinnedIds,
      lastUsedAt: (project) => projectLastUsed(project, usedAt),
    });
  }, [projects, choices, pinnedIds, workspace, scratch, environmentId]);
  return searchDestinations(destinations, query).map(({ name, path, project }) => ({
    key: path, name, searchText: "", lastUsed: 0, selected: false, hostLabel: null,
    icon: project ? projectIconSourceOf(project) : null,
    target: { hostId: environmentId, path },
  }));
}

export function ThreadWorkspaceSheet({ route }: StaticScreenProps<WorkspaceTarget>) {
  const { environmentId, threadId, recovery, scratch } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const state = useSessionWorkspace(environmentId, { sessionId: threadId });
  const workspace = state.data;
  const [query, setQuery] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const rows = useDestinationRows(route.params, workspace, query);
  const showsNoProject = !recovery && query.trim() === "";
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = scratch ? gt("Continue without project") : recovery ? gt("Choose a replacement folder") : gt("Move to project");
  const blocked = !workspace || workspace.busy || (recovery === true && !workspace.missing);
  const close = () => navigation.goBack();
  const move = async (folder: string | null) => {
    if (!workspace || blocked || moving) return;
    setMoving(true);
    setError(null);
    try {
      await moveSessionWorkspace(environmentId, threadId, { from: workspace.cwd, folder, onlyIfMissing: recovery });
      if (navigation.isFocused()) close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : gt("Could not move the session."));
    } finally {
      setMoving(false);
    }
  };
  const problem = error ?? (state.error ? (errorDisplayMessage(state.error) ?? state.error.message) : null);
  const browse = () => {
    if (!workspace) return;
    navigation.dispatch(StackActions.replace("AddProjectLocal", {
      environmentId,
      moveSession: { sessionId: threadId, from: workspace.cwd, onlyIfMissing: recovery, initialPath: workspace.initialPath },
    }));
  };
  return (
    <WorkspaceSheet title={title} close={close}>
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 py-4">
        <WorkspaceSummary workspace={workspace} recovery={recovery} scratch={scratch} />
        {!blocked && !scratch ? (
          <>
            <SearchField inputRef={inputRef} autoFocus={false} value={query} onChangeText={setQuery}
              placeholder={gt("Search by project name or folder path")}
              accessibilityLabel={gt("Search projects by name or folder path")} clearAccessibilityLabel={gt("Clear search")} />
            {rows.length > 0 || showsNoProject ? (
              <NewTaskProjectRows rows={rows} showsPath disabled={moving}
                onChoose={({ path }) => { inputRef.current?.blur(); void move(path); }}
                onClear={showsNoProject ? () => void move(null) : undefined} />
            ) : <Text accessibilityLiveRegion="polite">{gt("No matching projects")}</Text>}
          </>
        ) : null}
      </ScrollView>
      <View className="gap-2 border-t border-subtle-strong px-5 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
        {problem ? <Text accessibilityRole="alert" className="text-danger-foreground">{problem}</Text> : null}
        {blocked ? (
          <Button label={state.isPending ? gt("Checking…") : gt("Check again")} disabled={state.isPending} onPress={state.refresh} />
        ) : scratch ? (
          <Button label={gt("Continue")} tone="primary" onPress={() => void move(null)} loading={moving} fullWidth />
        ) : (
          <Button label={gt("Choose folder")} onPress={browse} loading={moving} fullWidth />
        )}
      </View>
    </WorkspaceSheet>
  );
}

function WorkspaceSheet({ title, close, children }: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return Platform.OS === "ios" ? (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader presentation="native" title={title} onClose={close} />
      {children}
    </View>
  ) : (
    <View collapsable={false} className="flex-1 bg-header">
      <AppBar sheet title={title} hideBottomBorder onBack={close} />
      <ScreenContent>{children}</ScreenContent>
    </View>
  );
}

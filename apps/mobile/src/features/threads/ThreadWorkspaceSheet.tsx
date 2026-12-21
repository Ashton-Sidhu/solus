import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { exactNameMatchesFirst } from "@solus/client-core/exact-name-match";
import { projectDestinationSearch } from "@solus/client-core/project-destination-search";
import { hostPathBaseName } from "@solus/contracts/host-path";
import type { SessionWorkspaceState } from "@solus/contracts/session-workspace";
import { useListened } from "@solus-mobile/app/app-context";
import { isHomeFolder } from "@solus-mobile/features/workspace/folder-choices";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { solus } from "../../runtime";
import { useSessionWorkspace } from "./session-workspace";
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

export function ThreadWorkspaceSheet({ route }: StaticScreenProps<WorkspaceTarget>) {
  const { environmentId, threadId, recovery, scratch } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const state = useSessionWorkspace(environmentId, { sessionId: threadId });
  const workspace = state.data;
  const [query, setQuery] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const matches = projectDestinationSearch(query);
  const showNoProject = query.trim() === "";
  const folders = exactNameMatchesFirst(
    useListened(folderChoices.changes, () => folderChoices.choicesOf(environmentId)).flatMap(
      (choice) =>
        !isHomeFolder(choice) && choice.folder.path !== workspace?.cwd && matches(choice.folder.folderName, choice.folder.path)
          ? [{ title: choice.folder.folderName, path: choice.folder.path }]
          : [],
    ),
    query,
    (folder) => [folder.title, hostPathBaseName(folder.path)],
  );
  const [chosen, setSelection] = useState<{ path: string | null } | null>(null);
  const selection = (chosen?.path === null ? showNoProject : folders.some((folder) => folder.path === chosen?.path))
    ? chosen : null;
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = gt(scratch ? "Continue without project" : recovery ? "Choose a replacement folder" : "Move to project");
  const blocked = !workspace || workspace.busy || (recovery === true && !workspace.missing);
  const close = () => navigation.goBack();
  const submit = async () => {
    if (!workspace || blocked || moving || (!scratch && !selection)) return;
    setMoving(true);
    setError(null);
    try {
      await solus.git.moveWorkspace(environmentId, threadId, { from: workspace.cwd, folder: selection?.path ?? null, onlyIfMissing: recovery });
      if (navigation.isFocused()) close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : gt("Could not move the session."));
    } finally {
      setMoving(false);
    }
  };
  const content = (
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-4 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) }}>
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
      {!blocked && !scratch && !recovery ? (
        <SearchField inputRef={inputRef} autoFocus={false} value={query} onChangeText={setQuery}
          placeholder={gt("Search by project name or folder path")}
          accessibilityLabel={gt("Search projects by name or folder path")} clearAccessibilityLabel={gt("Clear search")} />
      ) : null}
      <WorkspaceActions
        workspace={workspace}
        recovery={recovery === true}
        scratch={scratch === true}
        blocked={blocked}
        moving={moving}
        selection={selection}
        folders={folders}
        showNoProject={showNoProject}
        choose={setSelection}
        error={error ?? (state.error ? (errorDisplayMessage(state.error, m) ?? state.error.message) : null)}
        checking={state.isPending}
        check={state.refresh}
        onChooseFolder={() => {
          if (!workspace) return;
          navigation.dispatch(StackActions.replace("AddProjectLocal", {
            environmentId,
            moveSession: { sessionId: threadId, from: workspace.cwd, onlyIfMissing: recovery, initialPath: workspace.initialPath },
          }));
        }}
        onSubmit={() => void submit()}
      />
    </ScrollView>
  );
  return <WorkspaceSheet title={title} close={close}>{content}</WorkspaceSheet>;
}

function WorkspaceActions(props: {
  workspace: SessionWorkspaceState | null;
  recovery: boolean;
  scratch: boolean;
  blocked: boolean;
  moving: boolean;
  selection: { path: string | null } | null;
  showNoProject: boolean;
  folders: readonly { title: string; path: string }[];
  choose: (selection: { path: string | null }) => void;
  error: string | null;
  checking: boolean;
  check: () => void;
  onChooseFolder: () => void;
  onSubmit: () => void;
}) {
  const gt = useGT();
  return (
    <>
      {props.workspace?.busy ? <Text>{gt("Wait for running and queued work to finish.")}</Text> : null}
      {props.recovery && props.workspace && !props.workspace.missing
        ? <Text>{gt("The workspace folder is available again.")}</Text> : null}
      {props.error ? <Text accessibilityRole="alert" className="text-danger-foreground">{props.error}</Text> : null}
      {props.blocked ? (
        <Button label={props.checking ? gt("Checking…") : gt("Check again")} disabled={props.checking} onPress={props.check} />
      ) : (
        <>
          {!props.scratch && !props.recovery ? (
            <WorkspaceChoices showNoProject={props.showNoProject} folders={props.folders} selected={props.selection} disabled={props.moving} choose={props.choose} />
          ) : null}
          {!props.scratch ? (
            <Button label={gt("Choose folder")} disabled={props.moving} onPress={props.onChooseFolder} />
          ) : null}
          {props.scratch || !props.recovery ? (
            <Button label={props.scratch ? gt("Continue") : gt("Move session")} tone="primary"
              onPress={props.onSubmit} loading={props.moving} disabled={!props.scratch && !props.selection} fullWidth />
          ) : null}
        </>
      )}
    </>
  );
}

function WorkspaceChoices({ folders, selected, disabled, choose, showNoProject }: {
  showNoProject: boolean;
  folders: readonly { title: string; path: string }[];
  selected: { path: string | null } | null;
  disabled: boolean;
  choose: (destination: { path: string | null }) => void;
}) {
  const gt = useGT();
  const choices: { title: string; path: string | null }[] = [...folders];
  if (showNoProject) choices.push({ title: gt("No project"), path: null });
  return (
    <View className="gap-2">
      {choices.length === 0 ? <Text accessibilityLiveRegion="polite">{gt("No matching projects")}</Text> : null}
      {choices.map(({ title, path }) => (
        <Pressable key={path ?? "scratch"} accessibilityRole="radio"
          accessibilityState={{ checked: selected?.path === path }}
          disabled={disabled} onPress={() => choose({ path })}
          className={selected?.path === path ? "rounded-xl border border-primary bg-subtle p-3" : "rounded-xl border border-subtle-strong p-3"}>
          <Text className="font-t3-medium">{title}</Text>
          {path ? <Text className="font-mono text-xs text-foreground-secondary">{path}</Text> : null}
        </Pressable>
      ))}
    </View>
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

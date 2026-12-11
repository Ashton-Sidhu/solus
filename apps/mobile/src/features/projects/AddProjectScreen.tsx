import { useHostDisplay } from "../../lib/use-host-display";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { SetupHost } from "@solus-mobile/features/projects/project-setup";
import { isWaitingForHost } from "@solus/client-core/host-readiness";
import { projectSetup } from "../layout/workspace/host-stores";
import { plainProjectName } from "@solus/contracts/projects";
import { hostPathBaseName } from "@solus/contracts/host-path";
import { moveSessionWorkspace } from "../threads/session-workspace";
import type { FolderMove } from "./AddProjectLocalRoute";
import { solus } from "../../runtime";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Button } from "../../components/ui/Button";
import {
  githubCloneUrl,
  isIncompleteGithubOwnerPath,
  normalizePastedCloneUrl,
} from "@solus-mobile/lib/shared/clone-url";
import {
  getAddProjectInitialQuery,
  getCloneDestinationBrowsePath,
  getCloneDestinationPath,
  getCloneDirectoryName,
  getNewProjectPathPreview,
  resolveAddProjectPath,
} from "@solus-mobile/lib/client/operations/projects";
import { visibleBrowseEntries } from "@solus-mobile/lib/shared/browse-entries";
import { getFilesystemBrowsePath } from "@solus-mobile/lib/client/state/filesystem";
import {
  appendBrowsePathSegment,
  inferProjectTitleFromPath,
  isWindowsPlatform,
} from "@solus-mobile/lib/client/state/projects";
import { resolvePastedPath } from "@solus-mobile/lib/shared/path";
import {
  StackActions,
  useNavigation,
  type NavigationState,
  type ParamListBase,
} from "@react-navigation/native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { m } from "../../i18n/messages";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { GITHUB_SOURCE_ICON, SourceControlIcon } from "./SourceControlIcon";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { resolveAddProjectHost } from "./AddProjectScreen.logic";
import {
  createNewTaskDraft,
  setComposerDraftText,
} from "../threads/composer-drafts";

function errorMessage(error: unknown): string {
  return error instanceof Error && errorDisplayMessage(error, m) !== null
    ? (errorDisplayMessage(error, m) ?? error.message)
    : m(msg("An error occurred."));
}

function stringParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

type AddProjectRemoteSource = "url" | "github";

function sourceFromParam(value: string | string[] | undefined): AddProjectRemoteSource {
  return stringParam(value) === "github" ? "github" : "url";
}

function remoteSourcePathHint(source: AddProjectRemoteSource): string {
  return source === "url" ? m(msg("URL", { $context: "placeholder for a git URL field" })) : "owner/repo";
}

function SectionTitle(props: { readonly children: string }) {
  return (
    <Text
      className={
        Platform.OS === "android"
          ? "px-4 text-sm font-t3-medium text-primary-text"
          : "px-1 text-2xs font-t3-bold tracking-[0.7px] uppercase text-foreground-muted"
      }
    >
      {props.children}
    </Text>
  );
}

function AddProjectShell(props: { readonly children: ReactNode; readonly title: string }) {
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={props.title}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: Platform.OS === "android" ? 16 : 20,
          paddingTop: 16,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
          gap: Platform.OS === "android" ? 16 : 10,
        }}
      >
        {props.children}
      </ScrollView>
    </SettingsScreen>
  );
}

function ListSection(props: { readonly children: ReactNode }) {
  return (
    <View
      className={
        Platform.OS === "android"
          ? "overflow-hidden rounded-[28px] bg-grouped-card"
          : "overflow-hidden rounded-[24px] bg-grouped-card"
      }
    >
      {props.children}
    </View>
  );
}

function HostOptionRow(
  props: Omit<Parameters<typeof ListRow>[0], "subtitle"> & {
    readonly host: SetupHost;
  },
) {
  const { host, ...row } = props;
  const messages = useMessages();
  return (
    <ListRow
      {...row}
      subtitle={
        host.readiness === "ready"
          ? undefined
          : isWaitingForHost(host.readiness)
            ? messages(msg("Connecting..."))
            : messages(msg("Offline", { $context: "connection status" }))
      }
    />
  );
}

function ListRow(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly isFirst?: boolean;
  readonly right?: ReactNode;
  readonly onPress?: () => void;
}) {
  if (Platform.OS === "android") {
    return (
      <NavigationRow
        className="bg-grouped-card"
        title={props.title}
        subtitle={props.subtitle}
        leading={props.icon}
        trailing={props.right}
        disabled={props.disabled}
        onPress={props.onPress}
        accessibilityRole={props.selected !== undefined ? "radio" : "button"}
        accessibilityState={props.selected !== undefined ? { checked: props.selected } : undefined}
      />
    );
  }
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "bg-grouped-card px-3.5 py-2.5 active:opacity-70",
        !props.isFirst && "border-t border-border-subtle",
        props.disabled && "opacity-[0.45]",
      )}
    >
      <View className="flex-row items-center gap-3">
        <View
          className={
            props.selected
              ? "h-7 w-7 items-center justify-center rounded-full bg-primary"
              : "h-7 w-7 items-center justify-center"
          }
        >
          {props.icon}
        </View>
        <View className="flex-1 gap-0.5">
          <Text className="text-base leading-snug font-t3-bold">{props.title}</Text>
          {props.subtitle ? (
            <Text className="text-sm leading-snug text-foreground-muted" numberOfLines={2}>
              {props.subtitle}
            </Text>
          ) : null}
        </View>
        {"right" in props ? (
          props.right
        ) : !props.disabled ? (
          <SymbolView
            name="chevron.right"
            size={13}
            tintColorClassName="accent-chevron"
            type="monochrome"
          />
        ) : null}
      </View>
    </Pressable>
  );
}

function PrimaryActionButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly onPress: () => void;
}) {
  return <Button {...props} tone="primary" fullWidth />;
}

function ProjectPathInput(props: {
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit: () => void;
}) {
  return (
    <TextInput
      className="h-12 min-h-12 rounded-[24px] px-4 py-0 text-base leading-snug"
      value={props.value}
      onChangeText={(text) => props.onChangeText(resolvePastedPath(props.value, text))}
      autoCapitalize="none"
      autoCorrect={false}
      placeholder="~/projects/my-app"
      returnKeyType="done"
      onSubmitEditing={props.onSubmit}
    />
  );
}

function useBrowsePathInput(
  host: SetupHost | null,
  pinnedDirectoryName = "",
  initialPath?: string,
) {
  const hostId = host?.hostId ?? null;
  const clonePathCaseSensitive = !isWindowsPlatform(host?.platform ?? "");
  const seedPath = getCloneDestinationPath(
    getAddProjectInitialQuery(initialPath ?? host?.projectsRoot ?? null),
    pinnedDirectoryName,
  );
  const [paths, setPaths] = useState<{
    readonly byHost: ReadonlyMap<string, string>;
    readonly last: string;
  }>(() => ({ byHost: new Map(), last: seedPath }));
  const pathInput = hostId === null ? paths.last : (paths.byHost.get(hostId) ?? seedPath);
  const commitPathInput = (path: string) =>
    setPaths((current) => {
      const byHost = new Map(current.byHost);
      if (hostId !== null) {
        byHost.set(hostId, path);
      }
      return { byHost, last: path };
    });
  const setPathInput = commitPathInput;
  const navigateToBrowsePath = (input: {
    browseDirectoryPath: string;
    selectedDirectoryName?: string;
  }) => {
    const selectedDirectoryPath = input.selectedDirectoryName
      ? appendBrowsePathSegment(input.browseDirectoryPath, input.selectedDirectoryName)
      : input.browseDirectoryPath;
    const nextPathInput =
      pinnedDirectoryName && input.selectedDirectoryName
        ? getCloneDestinationBrowsePath({
            browseDirectoryPath: input.browseDirectoryPath,
            selectedDirectoryName: input.selectedDirectoryName,
            cloneDirectoryName: pinnedDirectoryName,
            caseSensitive: clonePathCaseSensitive,
          })
        : getCloneDestinationPath(selectedDirectoryPath, pinnedDirectoryName);
    commitPathInput(nextPathInput);
  };
  return { pathInput, setPathInput, navigateToBrowsePath };
}

function useSetupHosts(selectedHostId: string | null = null): ReadonlyArray<SetupHost> {
  useEffect(() => projectSetup.watchHosts(), []);
  const hosts = useListened(projectSetup.changes, projectSetup.hosts);
  return hosts.filter((host) => host.readiness === "ready" || host.hostId === selectedHostId);
}

function useSelectedHost(requestedHostId: string | null): {
  readonly hostOptions: ReadonlyArray<SetupHost>;
  readonly selectedHost: SetupHost | null;
  readonly setSelectedHostId: (hostId: string) => void;
} {
  const [selectedHostId, setSelectedHostId] = useState(requestedHostId);
  const [previousRequest, setPreviousRequest] = useState(requestedHostId);
  if (previousRequest !== requestedHostId) {
    setPreviousRequest(requestedHostId);
    setSelectedHostId(requestedHostId);
  }
  const hostOptions = useSetupHosts(selectedHostId);
  const selectedHost =
    hostOptions.find((host) => host.hostId === selectedHostId) ??
    hostOptions.find((host) => host.readiness === "ready") ??
    null;

  return {
    hostOptions,
    selectedHost,
    setSelectedHostId,
  };
}

function EmptyHostState() {
  const navigation = useNavigation();
  const gt = useGT();

  return (
    <View className="items-center gap-3 rounded-2xl bg-grouped-card px-5 py-8">
      <Text className="text-center text-lg font-t3-bold">{gt("Environment unavailable")}</Text>
      <Text className="text-center text-sm leading-normal text-foreground-muted">
        {gt("Start or reconnect an environment before adding a project.")}
      </Text>
      <View className="mt-1">
        <Button
          label={gt("Add environment")}
          tone="primary"
          onPress={() => navigation.dispatch(StackActions.replace("ConnectionsNew"))}
        />
      </View>
    </View>
  );
}

function SourceControlRow(props: {
  readonly source: AddProjectRemoteSource;
  readonly selectedHostId: string;
  readonly solusProjectId: string | null;
  readonly ready: boolean;
  readonly hint: string;
  readonly isFirst: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const title =
    props.source === "url"
      ? gt("Git URL")
      : gt("{provider} repository", { provider: "GitHub" });
  const subtitle =
    props.source === "url"
      ? gt("Clone from a remote URL")
      : gt("Clone {provider} {hint}", { provider: "GitHub", hint: props.hint });
  const icon =
    props.source === "url" ? (
      <SymbolView
        name="link"
        size={Platform.OS === "android" ? 24 : 17}
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    ) : (
      <SourceControlIcon
        icon={GITHUB_SOURCE_ICON}
        size={Platform.OS === "android" ? 24 : 18}
        colorClassName="accent-icon"
      />
    );

  if (!props.ready) {
    return (
      <ListRow title={title} subtitle={props.hint} icon={icon} disabled isFirst={props.isFirst} />
    );
  }

  return (
    <ListRow
      title={title}
      subtitle={subtitle}
      icon={icon}
      isFirst={props.isFirst}
      onPress={() =>
        navigation.dispatch(
          StackActions.push("AddProjectRepository", {
            environmentId: props.selectedHostId,
            source: props.source,
            solusProjectId: props.solusProjectId ?? undefined,
          }),
        )
      }
    />
  );
}

export function AddProjectSourceScreen(props: {
  readonly environmentId?: string | string[];
  readonly solusProjectId?: string | string[];
}) {
  const navigation = useNavigation();
  const solusProjectId = stringParam(props.solusProjectId);
  const { hostOptions, selectedHost, setSelectedHostId } = useSelectedHost(
    stringParam(props.environmentId),
  );
  const visibleHosts = useHostDisplay().rows(hostOptions, (host) => host.hostId);
  const isConnected = selectedHost?.readiness === "ready";
  const canCloneProject = isConnected;
  const canCreateProject = isConnected;
  const offersNewProject = solusProjectId === null && (selectedHost?.projectsRoot ?? null) !== null;
  const readiness = (source: AddProjectRemoteSource) => ({
    ready: source === "url" || source === "github",
    hint: "",
  });
  const gt = useGT();

  return (
    <AddProjectShell title={solusProjectId !== null ? gt("Add folder") : gt("Add project")}>
      {selectedHost === null ? <EmptyHostState /> : null}

      {visibleHosts.length > 0 && (hostOptions.length > 1 || (selectedHost !== null && !isConnected)) ? (
        <>
          <SectionTitle>{gt("Environments")}</SectionTitle>
          <ListSection>
            {visibleHosts.map((host, index) => (
              <HostOptionRow
                key={host.hostId}
                host={host}
                title={host.label}
                icon={
                  <EnvironmentMachineSymbol
                    kind="server"
                    size={Platform.OS === "android" ? 24 : 17}
                    tintColorClassName="accent-icon"
                  />
                }
                selected={host.hostId === selectedHost?.hostId}
                disabled={host.readiness !== "ready"}
                isFirst={index === 0}
                right={
                  host.hostId === selectedHost?.hostId ? (
                    <SymbolView
                      name="checkmark"
                      size={Platform.OS === "android" ? 20 : 14}
                      tintColorClassName="accent-icon"
                      type="monochrome"
                    />
                  ) : null
                }
                onPress={() => setSelectedHostId(host.hostId)}
              />
            ))}
          </ListSection>
        </>
      ) : null}

      {selectedHost ? (
        <>
          <ListSection>
            {offersNewProject ? (
              <ListRow
                title={gt("New project")}
                subtitle={gt("Start a new Git repository from a name")}
                disabled={!isConnected}
                icon={
                  <SymbolView
                    name="plus"
                    size={Platform.OS === "android" ? 24 : 17}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                  />
                }
                isFirst
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("AddProjectNew", {
                      environmentId: selectedHost.hostId,
                    }),
                  )
                }
              />
            ) : null}
            <ListRow
              title={gt("Local folder")}
              subtitle={
                canCreateProject
                  ? gt("Browse a folder on disk")
                  : gt("This connection cannot add projects.")
              }
              icon={
                <SymbolView
                  name="folder.badge.plus"
                  size={Platform.OS === "android" ? 24 : 17}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              }
              isFirst={!offersNewProject}
              disabled={!isConnected || !canCreateProject}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("AddProjectLocal", {
                    environmentId: selectedHost.hostId,
                    solusProjectId: solusProjectId ?? undefined,
                  }),
                )
              }
            />
            {(["url", "github"] as AddProjectRemoteSource[]).map((candidate) => (
              <SourceControlRow
                key={candidate}
                source={candidate}
                selectedHostId={selectedHost.hostId}
                solusProjectId={solusProjectId}
                ready={canCloneProject && readiness(candidate).ready}
                hint={
                  !canCloneProject
                    ? gt("This connection cannot clone projects.")
                    : readiness(candidate).ready
                      ? remoteSourcePathHint(candidate)
                      : (readiness(candidate).hint ?? "")
                }
                isFirst={false}
              />
            ))}
          </ListSection>
        </>
      ) : null}
    </AddProjectShell>
  );
}

function getActiveRoute(navigation: {
  getState: () => NavigationState<ParamListBase> | undefined;
}) {
  const state = navigation.getState();
  return state?.routes[state.index];
}

function useLeaveAddProject() {
  const navigation = useNavigation();
  return () => {
    if (!navigation.isFocused()) return;
    const state = navigation.getState();
    const routes = state?.routes.slice(0, state.index + 1) ?? [];
    const opener = routes.findLastIndex((route) => !route.name.startsWith("AddProject"));
    navigation.dispatch(StackActions.pop(routes.length - 1 - opener));
  };
}

function useOpenNewTaskDraft() {
  const navigation = useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const selectDetail = useSelectWorkspaceDetail();
  return (
    params: {
      environmentId: string;
      projectId: string;
      title: string;
      cloning?: "1";
      draftId?: string;
    },
    originRoute: NavigationState<ParamListBase>["routes"][number] | undefined,
  ) => {
    const activeRoute = getActiveRoute(navigation);
    if (
      !originRoute ||
      activeRoute?.key !== originRoute.key ||
      activeRoute.name !== originRoute.name ||
      activeRoute.params !== originRoute.params
    )
      return;
    selectDetail({ name: "Thread", params: { draft: params } });
  };
}

async function draftWithPrompt(
  environmentId: string,
  projectId: string,
  prompt: string,
): Promise<string> {
  const draftId = createNewTaskDraft({ environmentId, projectId });
  setComposerDraftText(draftId, prompt);
  return draftId;
}

function useHostFromParam(hostIdParam: string | string[] | undefined): SetupHost | null {
  return resolveAddProjectHost(useSetupHosts(), stringParam(hostIdParam));
}

export function AddProjectRepositoryScreen(props: {
  readonly environmentId?: string | string[];
  readonly source?: string | string[];
  readonly solusProjectId?: string | string[];
}) {
  const navigation = useNavigation();
  const host = useHostFromParam(props.environmentId);
  const source = sourceFromParam(props.source);
  const solusProjectId = stringParam(props.solusProjectId) ?? undefined;
  const [repositoryInput, setRepositoryInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gt = useGT();

  const lookupRepository = async () => {
    if (!host || repositoryInput.trim().length === 0 || isSubmitting) return;
    if (source === "github" && isIncompleteGithubOwnerPath(repositoryInput)) {
      setError(m(msg("Enter the full owner/repository name.")));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    if (source === "url") {
      const remoteUrl = normalizePastedCloneUrl(repositoryInput);
      navigation.dispatch(
        StackActions.push("AddProjectDestination", {
          environmentId: host.hostId,
          source,
          solusProjectId,
          remoteUrl,
          repositoryTitle: remoteUrl,
          repositoryName: getCloneDirectoryName(remoteUrl),
        }),
      );
      setIsSubmitting(false);
      return;
    }

    const slug = repositoryInput
      .trim()
      .replace(/^https?:\/\/github\.com\//i, "")
      .replace(/\.git\/?$|\/$/g, "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) {
      setError(gt("Enter a GitHub repository as owner/name."));
    } else {
      navigation.dispatch(
        StackActions.push("AddProjectDestination", {
          environmentId: host.hostId,
          source,
          solusProjectId,
          remoteUrl: "https://github.com/" + slug + ".git",
          repositoryTitle: slug,
          repositoryName: getCloneDirectoryName(slug),
        }),
      );
    }
    setIsSubmitting(false);
  };

  return (
    <AddProjectShell
      title={source === "url" ? gt("Git URL") : "GitHub"}
    >
      {error ? <ErrorBanner message={error} /> : null}
      {host ? (
        <>
          <TextInput
            className="h-12 min-h-12 rounded-[24px] px-4 py-0 text-base leading-snug"
            value={repositoryInput}
            onChangeText={setRepositoryInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={
              source === "url"
                ? githubCloneUrl("org/repo")
                : remoteSourcePathHint(source)
            }
            returnKeyType="next"
            onSubmitEditing={() => void lookupRepository()}
          />
          <PrimaryActionButton
            label={source === "url" ? gt("Continue") : gt("Lookup repository")}
            disabled={isSubmitting || repositoryInput.trim().length === 0}
            onPress={() => void lookupRepository()}
            loading={isSubmitting}
          />
        </>
      ) : (
        <EmptyHostState />
      )}
    </AddProjectShell>
  );
}

function FolderBrowser(props: {
  readonly host: SetupHost;
  readonly pathInput: string;
  readonly setPathInput: (path: string) => void;
  readonly navigateToBrowsePath: (input: {
    readonly browseDirectoryPath: string;
    readonly selectedDirectoryName?: string;
  }) => void;
  readonly pinnedDirectoryName?: string;
}) {
  const browsePath = getFilesystemBrowsePath(props.pathInput, props.host.platform);
  const { hostId, readiness } = props.host;
  const mayReadFiles = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.files.read"),
  );
  const canReadFiles = readiness === "ready" && mayReadFiles;
  const browseState = useHostQuery(
    projectSetup.folderListings,
    canReadFiles && browsePath.directoryPath.length > 0
      ? projectSetup.folderListings.key(hostId, { path: browsePath.directoryPath })
      : null,
  );
  const pinnedDirectoryName = props.pinnedDirectoryName ?? "";
  const pinnedDirectoryMatches = isWindowsPlatform(props.host.platform)
    ? browsePath.filterQuery.toLowerCase() === pinnedDirectoryName.toLowerCase()
    : browsePath.filterQuery === pinnedDirectoryName;
  const browseFilterQuery = pinnedDirectoryMatches ? "" : browsePath.filterQuery;
  const shownBrowseEntries = visibleBrowseEntries(browseState.data ?? [], browseFilterQuery);
  const gt = useGT();

  return (
    <>
      <SectionTitle>{gt("Browse folders")}</SectionTitle>
      {!canReadFiles && !isWaitingForHost(readiness) ? (
        <ErrorBanner
          message={
            readiness === "ready"
              ? gt("This connection cannot browse host folders.")
              : gt("Reconnect to this environment.")
          }
        />
      ) : null}
      {browseState.error ? <ErrorBanner message={browseState.error.message} /> : null}
      <ListSection>
        {isWaitingForHost(readiness) || (browseState.isPending && browseState.data === null) ? (
          <View className="items-center py-5">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
          </View>
        ) : null}
        {browsePath.canBrowseUp ? (
          <ListRow
            title=".."
            icon={
              <SymbolView
                name="arrow.turn.left.up"
                size={Platform.OS === "android" ? 24 : 17}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            }
            isFirst
            right={null}
            onPress={() => {
              if (browsePath.parentPath) {
                void props.navigateToBrowsePath({
                  browseDirectoryPath: browsePath.parentPath,
                });
              }
            }}
          />
        ) : null}
        {shownBrowseEntries.map((entry, index) => (
          <ListRow
            key={entry.fullPath}
            title={entry.name}
            icon={
              <SymbolView
                name="folder"
                size={Platform.OS === "android" ? 24 : 17}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            }
            isFirst={index === 0 && !browsePath.canBrowseUp}
            right={null}
            onPress={() => {
              void props.navigateToBrowsePath({
                browseDirectoryPath: browsePath.directoryPath,
                selectedDirectoryName: entry.name,
              });
            }}
          />
        ))}
      </ListSection>
    </>
  );
}

export function AddProjectNewScreen(props: { readonly environmentId?: string | string[] }) {
  const openNewTaskDraft = useOpenNewTaskDraft();
  const navigation = useNavigation();
  const hostOptions = useSetupHosts().filter((option) => option.projectsRoot !== null);
  const [selectedHostId, setSelectedHostId] = useState(() => stringParam(props.environmentId));
  const host = resolveAddProjectHost(hostOptions, selectedHostId);
  const [name, setName] = useState("");
  const [publishes, setPublishes] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmedName = name.trim();
  const gt = useGT();
  const pathPreview =
    host?.projectsRoot != null ? getNewProjectPathPreview(host.projectsRoot, trimmedName) : null;

  const visibleHosts = useHostDisplay().rows(hostOptions, (option) => option.hostId);
  const showMachines = visibleHosts.length > 0 && (hostOptions.length > 1 || host === null);
  const machineRows = showMachines ? (
    <ListSection>
      {visibleHosts.map((option, index) => {
        const selected = option.hostId === host?.hostId;
        return (
          <ListRow
            key={option.hostId}
            title={option.label}
            icon={
              <EnvironmentMachineSymbol
                kind="server"
                size={Platform.OS === "android" ? 24 : 17}
                tintColorClassName="accent-icon"
              />
            }
            selected={selected}
            disabled={isSubmitting}
            isFirst={index === 0}
            right={
              selected ? (
                <SymbolView
                  name="checkmark"
                  size={Platform.OS === "android" ? 20 : 14}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              ) : null
            }
            onPress={() => setSelectedHostId(option.hostId)}
          />
        );
      })}
    </ListSection>
  ) : null;

  const submittingRef = useRef(false);
  const submit = async () => {
    if (!host || trimmedName.length === 0 || submittingRef.current) return;
    const originRoute = getActiveRoute(navigation);
    submittingRef.current = true;
    setError(null);
    setIsSubmitting(true);
    try {
      const { project, publishError } = await projectSetup.create(
        host.hostId,
        trimmedName,
        publishes && host.canPublish,
      );
      if (publishError) Dialog.alert(gt("Project created"), errorMessage(publishError));
      openNewTaskDraft(
        {
          environmentId: host.hostId,
          projectId: project.path,
          title: trimmedName,
        },
        originRoute,
      );
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AddProjectShell title={gt("New project")}>
      {error ? <ErrorBanner message={error} /> : null}
      {host ? (
        <>
          <TextInput
            className="h-12 min-h-12 rounded-[24px] px-4 py-0 text-base leading-snug"
            value={name}
            onChangeText={setName}
            autoCorrect={false}
            autoFocus
            placeholder={gt("Project name")}
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
          />
          {pathPreview !== null ? (
            <Text className="px-1 text-sm leading-snug text-foreground-muted" numberOfLines={2}>
              {trimmedName.length > 0
                ? showMachines
                  ? gt("Creates {path} on {environment}", {
                      path: pathPreview,
                      environment: host.label,
                    })
                  : gt("Creates {path}", { path: pathPreview })
                : showMachines
                  ? gt("Goes in {path} on {environment}", {
                      path: host.projectsRoot,
                      environment: host.label,
                    })
                  : gt("Goes in {path}", { path: host.projectsRoot })}
            </Text>
          ) : null}
          {machineRows}
          {host.canPublish && (
            <ListSection>
              <ListRow
                isFirst
                title={gt("Create private repository on {provider}", { provider: "GitHub" })}
                icon={
                  <SourceControlIcon
                    icon={GITHUB_SOURCE_ICON}
                    size={18}
                    colorClassName="accent-icon"
                  />
                }
                right={
                  <ThemedSwitch
                    accessibilityLabel={gt("Create private repository on {provider}", {
                      provider: "GitHub",
                    })}
                    value={publishes}
                    onValueChange={setPublishes}
                  />
                }
                onPress={() => setPublishes((value) => !value)}
              />
            </ListSection>
          )}
          <PrimaryActionButton
            label={gt("Create project")}
            disabled={isSubmitting || trimmedName.length === 0}
            onPress={() => void submit()}
            loading={isSubmitting}
          />
          <ListSection>
            <ListRow
              title={gt("Add existing project")}
              subtitle={gt("Open a folder or clone a repository")}
              icon={
                <SymbolView
                  name="folder.badge.plus"
                  size={Platform.OS === "android" ? 24 : 17}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              }
              isFirst
              onPress={() =>
                navigation.canGoBack()
                  ? navigation.goBack()
                  : navigation.dispatch(StackActions.replace("AddProject"))
              }
            />
          </ListSection>
        </>
      ) : hostOptions.length > 0 ? (
        machineRows
      ) : (
        <EmptyHostState />
      )}
    </AddProjectShell>
  );
}

export function AddProjectLocalFolderScreen(props: {
  readonly moveSession?: FolderMove;
  readonly environmentId?: string | string[];
  readonly solusProjectId?: string | string[];
  readonly projectWith?: string | string[];
}) {
  const host = useHostFromParam(props.environmentId);
  const solusProjectId = stringParam(props.solusProjectId);
  const projectWith = stringParam(props.projectWith);
  const addsFolder = solusProjectId !== null || projectWith !== null;
  const canCreateProject = host?.readiness === "ready";
  const navigation = useNavigation();
  const openNewTaskDraft = useOpenNewTaskDraft();
  const leaveAddProject = useLeaveAddProject();
  const { navigateToBrowsePath, pathInput, setPathInput } = useBrowsePathInput(
    host,
    "",
    props.moveSession?.initialPath,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gt = useGT();

  const submitPath = async () => {
    if (!host || isSubmitting) return;
    setError(null);
    const resolved = resolveAddProjectPath(
      {
        rawPath: pathInput,
        currentProjectCwd: null,
        platform: host.platform,
      },
      m,
    );
    if (!resolved.ok) {
      setError(resolved.error);
      return;
    }

    if (props.moveSession) {
      setIsSubmitting(true);
      try {
        const { sessionId, from, onlyIfMissing } = props.moveSession;
        await moveSessionWorkspace(host.hostId, sessionId, { from, folder: resolved.path, onlyIfMissing });
        if (navigation.isFocused()) navigation.goBack();
      } catch (failure) {
        setError(errorMessage(failure));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (projectWith !== null) {
      const { hostId } = host;
      Dialog.prompt({
        title: gt("Project name"),
        initialValue: plainProjectName([
          hostPathBaseName(projectWith),
          hostPathBaseName(resolved.path),
        ]),
        confirmText: gt("Make", { $context: "verb, makes a new project" }),
        onConfirm: (name) => {
          setIsSubmitting(true);
          void projectSetup
            .makeProject(hostId, name, [projectWith, resolved.path])
            .then(
              () => navigation.goBack(),
              (failure) => setError(errorMessage(failure)),
            )
            .then(() => setIsSubmitting(false));
        },
      });
      return;
    }

    setIsSubmitting(true);
    const originRoute = getActiveRoute(navigation);
    try {
      if (solusProjectId !== null) {
        await projectSetup.addProjectFolder(host.hostId, solusProjectId, resolved.path);
        setIsSubmitting(false);
        leaveAddProject();
        return;
      }
      const folder = await projectSetup.addFolder(host.hostId, resolved.path);
      if (folder)
        openNewTaskDraft(
          {
            environmentId: host.hostId,
            projectId: folder.path,
            title: folder.folderName,
          },
          originRoute,
        );
      else
        Dialog.alert(
          gt("Project added"),
          gt(
            "The project was created but has not reached this device yet. It will appear in the project list once the connection catches up.",
          ),
        );
    } catch (error) {
      setError(errorMessage(error));
    }
    setIsSubmitting(false);
  };

  return (
    <AddProjectShell
      title={
        props.moveSession ? gt("Choose folder") : projectWith !== null
          ? gt("Second folder")
          : solusProjectId !== null
            ? gt("Add folder")
            : gt("Local folder")
      }
    >
      {error ? <ErrorBanner message={error} /> : null}
      {host ? (
        <>
          {!canCreateProject ? (
            <ErrorBanner
              message={
                props.moveSession ? gt("The session host is unavailable.") : addsFolder
                  ? gt("This connection cannot add folders.")
                  : gt("This connection cannot add projects.")
              }
            />
          ) : null}
          <ProjectPathInput value={pathInput} onChangeText={setPathInput} onSubmit={submitPath} />
          <PrimaryActionButton
            label={
              props.moveSession ? gt("Move session") : projectWith !== null
                ? gt("Make project")
                : solusProjectId !== null
                  ? gt("Add folder")
                  : gt("Add project")
            }
            disabled={!canCreateProject || isSubmitting}
            onPress={submitPath}
            loading={isSubmitting}
          />
          <FolderBrowser
            host={host}
            navigateToBrowsePath={navigateToBrowsePath}
            pathInput={pathInput}
            setPathInput={setPathInput}
          />
        </>
      ) : (
        <EmptyHostState />
      )}
    </AddProjectShell>
  );
}

export function AddProjectDestinationScreen(props: {
  readonly environmentId?: string | string[];
  readonly remoteUrl?: string | string[];
  readonly repositoryTitle?: string | string[];
  readonly repositoryName?: string | string[];
  readonly prompt?: string | string[];
  readonly solusProjectId?: string | string[];
}) {
  const openNewTaskDraft = useOpenNewTaskDraft();
  const leaveAddProject = useLeaveAddProject();
  const navigation = useNavigation();
  const host = useHostFromParam(props.environmentId);
  const canCloneProject = host?.readiness === "ready";
  const remoteUrl = stringParam(props.remoteUrl);
  const repositoryTitle = stringParam(props.repositoryTitle);
  const prompt = stringParam(props.prompt);
  const solusProjectId = stringParam(props.solusProjectId);
  const repositoryName = stringParam(props.repositoryName)?.trim() ?? "";
  const { navigateToBrowsePath, pathInput, setPathInput } = useBrowsePathInput(
    host,
    repositoryName,
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gt = useGT();

  const submitPath = async () => {
    if (!host || !canCloneProject || !remoteUrl || isSubmitting) {
      return;
    }
    setError(null);
    const resolved = resolveAddProjectPath(
      {
        rawPath: pathInput,
        currentProjectCwd: null,
        platform: host.platform,
      },
      m,
    );
    if (!resolved.ok) {
      setError(resolved.error);
      return;
    }

    const originRoute = getActiveRoute(navigation);
    setIsSubmitting(true);
    try {
      const project = await projectSetup.clone(host.hostId, remoteUrl, resolved.path);
      if (solusProjectId !== null) {
        await projectSetup.addProjectFolder(host.hostId, solusProjectId, project.path);
        setIsSubmitting(false);
        leaveAddProject();
        return;
      }
      const environmentId = host.hostId;
      const projectId = project.path;
      openNewTaskDraft(
        {
          environmentId,
          projectId,
          title: inferProjectTitleFromPath(project.path),
          ...(prompt ? { draftId: await draftWithPrompt(environmentId, projectId, prompt) } : {}),
        },
        originRoute,
      );
    } catch (error) {
      setError(errorMessage(error));
    }
    setIsSubmitting(false);
  };

  return (
    <AddProjectShell title={gt("Clone destination")}>
      {error ? <ErrorBanner message={error} /> : null}
      {repositoryTitle ? (
        <View className="rounded-[24px] bg-grouped-card px-4 py-3">
          <Text className="text-base font-t3-bold">{repositoryTitle}</Text>
          <Text className="mt-0.5 text-xs text-foreground-muted" numberOfLines={2}>
            {remoteUrl}
          </Text>
        </View>
      ) : null}
      {host ? (
        <>
          <ProjectPathInput value={pathInput} onChangeText={setPathInput} onSubmit={submitPath} />
          <PrimaryActionButton
            label={solusProjectId !== null ? gt("Clone and add") : gt("Clone project")}
            disabled={!canCloneProject || isSubmitting || !remoteUrl}
            onPress={submitPath}
            loading={isSubmitting}
          />
          {!canCloneProject ? (
            <Text className="text-sm text-foreground-muted">
              {gt("This connection cannot clone projects.")}
            </Text>
          ) : null}
          <FolderBrowser
            host={host}
            navigateToBrowsePath={navigateToBrowsePath}
            pathInput={pathInput}
            setPathInput={setPathInput}
            pinnedDirectoryName={repositoryName}
          />
        </>
      ) : (
        <EmptyHostState />
      )}
    </AddProjectShell>
  );
}

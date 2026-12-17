import { StackActions, useNavigation } from "@react-navigation/native";
import type { SetupHost } from "@solus-mobile/features/projects/project-setup";
import { getNewProjectPathPreview } from "@solus-mobile/lib/client/operations/projects";
import {
  PROJECT_COLORS,
  PROJECT_TILE_COLORS,
  parseProjectBadgeIcon,
  projectMark,
  projectNameColor,
  withProjectBadge,
  type ProjectColor,
} from "@solus/contracts/project-badge";
import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useHostDisplay } from "../../lib/use-host-display";
import { projectSetup } from "../layout/workspace/host-stores";
import { AddProjectShell, ListRow, ListSection, PrimaryActionButton } from "./AddProjectControls";
import {
  EmptyHostState,
  FolderBrowser,
  errorMessage,
  getActiveRoute,
  stringParam,
  useBrowsePathInput,
  useOpenNewTaskDraft,
  useSetupHosts,
} from "./AddProjectScreen";
import { resolveAddProjectHost } from "./AddProjectScreen.logic";
import { GITHUB_SOURCE_ICON, SourceControlIcon } from "./SourceControlIcon";

export function AddProjectNewScreen(props: { readonly environmentId?: string | string[] }) {
  const hostOptions = useSetupHosts().filter((option) => option.projectsRoot !== null);
  const [selectedHostId, setSelectedHostId] = useState(() => stringParam(props.environmentId));
  const host = resolveAddProjectHost(hostOptions, selectedHostId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const gt = useGT();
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
            onPress={() => {
              setSelectedHostId(option.hostId);
              setError(null);
              setBrowsing(false);
            }}
          />
        );
      })}
    </ListSection>
  ) : null;

  return (
    <AddProjectShell title={gt("New project")}>
      {error ? <ErrorBanner message={error} /> : null}
      {host ? (
        <NewProjectForm
          host={host}
          machineRows={machineRows}
          browsing={browsing}
          setBrowsing={setBrowsing}
          isSubmitting={isSubmitting}
          setIsSubmitting={setIsSubmitting}
          setError={setError}
        />
      ) : hostOptions.length > 0 ? (
        machineRows
      ) : (
        <EmptyHostState />
      )}
    </AddProjectShell>
  );
}

function NewProjectForm(props: {
  readonly host: SetupHost;
  readonly machineRows: ReactNode;
  readonly browsing: boolean;
  readonly setBrowsing: (value: boolean) => void;
  readonly isSubmitting: boolean;
  readonly setIsSubmitting: (value: boolean) => void;
  readonly setError: (message: string | null) => void;
}) {
  const { host, machineRows, browsing, setBrowsing, isSubmitting, setIsSubmitting, setError } = props;
  const openNewTaskDraft = useOpenNewTaskDraft();
  const navigation = useNavigation();
  const browse = useBrowsePathInput(host);
  const [editingIcon, setEditingIcon] = useState(false);
  const [iconText, setIconText] = useState("");
  const [color, setColor] = useState<ProjectColor | null>(null);
  const [name, setName] = useState("");
  const [publishes, setPublishes] = useState(false);
  const trimmedName = name.trim();
  const gt = useGT();
  const pathPreview = getNewProjectPathPreview(browse.pathInput, trimmedName);
  const icon = parseProjectBadgeIcon(iconText);
  const badge = withProjectBadge(undefined, { color, icon: icon === "invalid" ? null : icon });
  const mark = projectMark({ name: trimmedName, badge });
  const colors = PROJECT_TILE_COLORS[mark.color];
  const automaticColor = projectNameColor(trimmedName);
  const canCreate = !!trimmedName && icon !== "invalid" && !isSubmitting && !browsing;

  const submittingRef = useRef(false);
  const submit = async () => {
    if (!canCreate || submittingRef.current) return;
    const originRoute = getActiveRoute(navigation);
    submittingRef.current = true;
    setError(null);
    setIsSubmitting(true);
    try {
      const { project, warnings } = await projectSetup.create(host.hostId, trimmedName, {
        publish: publishes && host.canPublish,
        parent: browse.pathInput,
        badge,
      });
      if (warnings.length) Dialog.alert(gt("Folder created"), warnings.join("\n"));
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
    <>
      <View className="flex-row items-center gap-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Change the project icon")}
          accessibilityState={{ expanded: editingIcon }}
          disabled={isSubmitting}
          className="size-12 items-center justify-center rounded-xl"
          style={{ backgroundColor: colors.background }}
          onPress={() => setEditingIcon(!editingIcon)}
        >
          {mark.emoji || mark.letters ? (
            <Text className="text-xl font-t3-bold" style={{ color: colors.letter }}>
              {mark.emoji ?? mark.letters}
            </Text>
          ) : (
            <SymbolView name="folder" size={22} tintColor={colors.letter} />
          )}
        </Pressable>
        <TextInput
          className="h-12 min-h-12 flex-1 rounded-[24px] px-4 py-0 text-base leading-snug"
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(null);
          }}
          editable={!isSubmitting}
          autoCorrect={false}
          autoFocus
          maxLength={200}
          placeholder={gt("Project name")}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
      </View>
      {editingIcon ? (
        <ListSection>
          <TextInput
            className="h-12 px-4 text-base"
            value={iconText}
            onChangeText={setIconText}
            editable={!isSubmitting}
            autoCorrect={false}
            maxLength={32}
            placeholder={gt("One or two letters, or one emoji")}
            accessibilityLabel={gt("Project icon")}
          />
          <View className="flex-row flex-wrap px-2 pb-2">
            {[null, ...PROJECT_COLORS].map((choice) => (
              <Pressable
                key={choice ?? "automatic"}
                accessibilityLabel={choice ?? gt("Automatic colour")}
                accessibilityRole="radio"
                accessibilityState={{ checked: color === choice }}
                disabled={isSubmitting}
                className="size-11 items-center justify-center"
                onPress={() => setColor(choice)}
              >
                <View
                  className="size-7 items-center justify-center rounded-full"
                  style={{ backgroundColor: PROJECT_TILE_COLORS[choice ?? automaticColor].background }}
                >
                  {choice === color ? (
                    <SymbolView name="checkmark" size={14} tintColor={colors.letter} />
                  ) : !choice ? (
                    <Text style={{ color: PROJECT_TILE_COLORS[automaticColor].letter }}>A</Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        </ListSection>
      ) : null}
      {icon === "invalid" ? <ErrorBanner message={gt("Use one or two letters, or one emoji.")} /> : null}
      <ListSection>
        <ListRow
          isFirst
          title={browsing ? gt("Use this location") : gt("Location")}
          subtitle={browsing ? browse.pathInput : pathPreview}
          icon={<SymbolView name="folder" size={18} tintColorClassName="accent-icon" />}
          disabled={isSubmitting}
          onPress={() => {
            setBrowsing(!browsing);
            setError(null);
          }}
        />
      </ListSection>
      {browsing ? <FolderBrowser host={host} {...browse} /> : null}
      <Text className="px-1 text-sm leading-snug text-foreground-muted">
        {gt("Solus will create a new folder and initialize Git.")}
      </Text>
      {machineRows}
      {host.canPublish && (
        <ListSection>
          <ListRow
            isFirst
            disabled={isSubmitting}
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
                disabled={isSubmitting}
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
        disabled={!canCreate}
        onPress={() => void submit()}
        loading={isSubmitting}
      />
      <ListSection>
        <ListRow
          title={gt("Use existing folders or Git")}
          disabled={isSubmitting}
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
  );
}

import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { Project } from "@solus/contracts/projects";
import {
  PROJECT_COLORS,
  projectColorSchema,
  projectBadgeIconText,
  parseProjectBadgeIcon,
  type ProjectColor,
} from "@solus/contracts/project-badge";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ControlPill } from "../components/ui/ControlPill";
import * as Dialog from "../components/ui/Dialog";
import { ListActionRow } from "../components/ui/ListActionRow";
import { Menu } from "../components/ui/Menu";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { ProjectRepositoriesSection } from "../features/settings/ProjectRepositoriesSection";
import { projectFolders, readFolderPageProjects } from "./project-folders";
import { solus } from "./runtime";

export function FolderProjects(props: {
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "workspaceRoot">[];
}) {
  const gt = useGT();
  const page = useListened(solus.projects.changes, () =>
    readFolderPageProjects(
      props.projects.map((project) => ({
        hostId: project.environmentId,
        path: project.workspaceRoot,
      })),
    ),
  );
  return (
    <>
      {page.sections.map(({ project, hostId }) => (
        <ProjectSection
          key={project.id}
          project={project}
          environmentId={EnvironmentId.make(hostId)}
        />
      ))}
      {page.loose.length > 0 ? (
        <SettingsSection title={gt("Project")}>
          {page.loose.map((checkout) => (
            <MakeProjectRow
              key={`${checkout.hostId}\n${checkout.path}`}
              environmentId={EnvironmentId.make(checkout.hostId)}
              path={checkout.path}
              hostLabel={props.projects.length > 1 ? checkout.hostLabel : undefined}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

function MakeProjectRow(props: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly hostLabel: string | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const canEdit = useAtomValue(projectFolders.update.permissionAtom(props.environmentId));
  return (
    <ListActionRow
      icon="plus"
      label={gt("Make a project")}
      description={props.hostLabel}
      disabled={!canEdit}
      onPress={() =>
        navigation.navigate("AddProjectLocal", {
          environmentId: props.environmentId,
          projectWith: props.path,
        })
      }
    />
  );
}

function ProjectSection(props: {
  readonly project: Project;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { project, environmentId } = props;
  const canEdit = useAtomValue(projectFolders.update.permissionAtom(environmentId));
  const [isBusy, setIsBusy] = useState(false);
  const disabled = !canEdit || isBusy;
  const run = (failureTitle: string, change: () => Promise<Project | void>) => {
    setIsBusy(true);
    return change()
      .then(
        () => undefined,
        (error) =>
          Dialog.alert(
            failureTitle,
            error instanceof Error ? error.message : gt("An error occurred."),
          ),
      )
      .then(() => setIsBusy(false));
  };
  const rename = () =>
    Dialog.prompt({
      title: gt("Rename project"),
      initialValue: project.name,
      confirmText: gt("Rename", { $context: "verb, renames a project" }),
      onConfirm: (name) =>
        void run(gt("Failed to rename the project"), () =>
          solus.projects.rename(project.id, name),
        ),
    });
  const changeIcon = () =>
    Dialog.prompt({
      title: gt("Project icon"),
      message: gt("One or two letters, or one emoji. Leave it empty to use the initials of the name."),
      initialValue: projectBadgeIconText(project.badge?.icon),
      confirmText: gt("Save"),
      onConfirm: (text) => {
        const icon = parseProjectBadgeIcon(text);
        if (icon === "invalid") {
          Dialog.alert(gt("Failed to change the icon"), gt("Type one or two letters, or one emoji."));
          return;
        }
        void run(gt("Failed to change the icon"), () => solus.projects.setBadge(project.id, { icon }));
      },
    });
  const changeColor = (color: ProjectColor | null) =>
    void run(gt("Failed to change the colour"), () => solus.projects.setBadge(project.id, { color }));
  const colorTitles = {
    gray: gt("Gray"),
    red: gt("Red"),
    orange: gt("Orange"),
    amber: gt("Amber"),
    yellow: gt("Yellow"),
    lime: gt("Lime"),
    green: gt("Green"),
    emerald: gt("Emerald"),
    teal: gt("Teal"),
    cyan: gt("Cyan"),
    sky: gt("Sky"),
    blue: gt("Blue"),
    indigo: gt("Indigo"),
    violet: gt("Violet"),
    purple: gt("Purple"),
    fuchsia: gt("Fuchsia"),
    pink: gt("Pink"),
    rose: gt("Rose"),
  } satisfies Record<ProjectColor, string>;
  const remove = () =>
    Dialog.confirm({
      title: gt("Delete {project}?", { project: project.name }),
      message: gt("Its folders and their files stay on the disk."),
      confirmText: gt("Delete", { $context: "verb, deletes a project" }),
      destructive: true,
      onConfirm: () =>
        void run(gt("Failed to delete the project"), () => solus.projects.delete(project.id)),
    });
  const optionsLabel = gt("{project} options", { project: project.name });
  return (
    <ProjectRepositoriesSection
      member={{ environmentId }}
      solusProjectId={project.id}
      title={project.name}
      trailing={
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={optionsLabel}
          title={project.name}
          actions={[
            {
              id: "rename",
              title: gt("Rename", { $context: "verb, renames a project" }),
              image: "pencil",
              attributes: { disabled },
            },
            {
              id: "icon",
              title: gt("Icon"),
              image: "face.smiling",
              attributes: { disabled },
            },
            {
              id: "color",
              title: gt("Colour"),
              image: "paintbrush",
              attributes: { disabled },
              subactions: [
                {
                  id: "color:automatic",
                  title: gt("Automatic"),
                  state: project.badge?.color ? "off" : "on",
                },
                ...PROJECT_COLORS.map((color) => ({
                  id: `color:${color}`,
                  title: colorTitles[color],
                  state: project.badge?.color === color ? ("on" as const) : ("off" as const),
                })),
              ],
            },
            {
              id: "delete",
              title: gt("Delete", { $context: "verb, deletes a project" }),
              image: "trash",
              attributes: { destructive: true, disabled },
            },
          ]}
          onPressAction={({ nativeEvent }) => {
            const event = nativeEvent.event;
            if (event === "rename") rename();
            else if (event === "icon") changeIcon();
            else if (event === "color:automatic") changeColor(null);
            else if (event.startsWith("color:")) {
              const color = projectColorSchema.safeParse(event.slice("color:".length));
              if (color.success) changeColor(color.data);
            } else if (event === "delete") remove();
          }}
        >
          <ControlPill icon="ellipsis" accessibilityLabel={optionsLabel} />
        </Menu>
      }
    >
      <ListActionRow
        icon="plus"
        label={gt("Add folder")}
        disabled={disabled}
        onPress={() => navigation.navigate("AddProject", { environmentId, solusProjectId: project.id })}
      />
    </ProjectRepositoriesSection>
  );
}

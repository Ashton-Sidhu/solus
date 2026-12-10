import {
  appendTrackedFolders,
  suggestedTrackedFolders,
} from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { PROJECT_TRACKED_FOLDERS_MAX, type ProjectTrackedFolder } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { projectFolders } from "../../solus/project-folders";
import { projectFolderRowKey, type ProjectFolderRow } from "../../solus/project-rows";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

export function ProjectRepositoriesSection(props: {
  readonly member: Pick<EnvironmentProject, "environmentId" | "trackedFolders">;
  readonly solusProjectId: string;
  readonly title: string;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { member, solusProjectId } = props;
  const gt = useGT();
  const tracked = member.trackedFolders ?? [];
  const canEdit = useAtomValue(projectFolders.update.permissionAtom(member.environmentId));
  const canReadFiles = canEdit;
  const listQuery = useEnvironmentQuery(
    canReadFiles
      ? projectFolders.listFolders({
          environmentId: member.environmentId,
          input: { solusProjectId },
        })
      : null,
  );
  const folders: ReadonlyArray<ProjectFolderRow> = listQuery.data?.folders ?? tracked;
  const onMember = folders.filter((folder) => folder.otherHost === undefined);
  const scanQuery = useEnvironmentQuery(
    canReadFiles
      ? projectFolders.scanFolders({
          environmentId: member.environmentId,
          input: { solusProjectId },
        })
      : null,
  );
  const suggested = suggestedTrackedFolders(onMember, scanQuery.data?.folders ?? []);
  const updateProject = useAtomCommand(projectFolders.update, { reportFailure: false });
  const [isSaving, setIsSaving] = useState(false);
  const isBusy = isSaving || listQuery.isPending;
  const added = onMember.filter((folder) => folder.discovered !== true);

  const save = async (
    change: { readonly track: ProjectTrackedFolder } | { readonly untrack: ProjectFolderRow },
  ) => {
    setIsSaving(true);
    const result = await updateProject({
      environmentId: member.environmentId,
      input: {
        solusProjectId,
        ...("track" in change
          ? { trackFolders: [{ path: change.track.path, name: change.track.name }] }
          : {
              untrackFolders: [{ path: change.untrack.path, otherHost: change.untrack.otherHost }],
            }),
      },
    });
    setIsSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Failed to update repositories"),
          error instanceof Error ? error.message : gt("An error occurred."),
        );
      }
      return;
    }
    listQuery.refresh();
  };

  const remove = (folder: ProjectFolderRow) =>
    Dialog.confirm({
      title: gt("Remove folder"),
      message: gt(
        "A new session in this project does not work in {name}. No file on the disk is deleted.",
        { name: folder.name },
      ),
      confirmText: gt("Remove", { $context: "verb, removes a folder from the project" }),
      destructive: true,
      onConfirm: () => void save({ untrack: folder }),
    });

  const add = (folder: ProjectTrackedFolder) => {
    const next = appendTrackedFolders(added, [folder]);
    if (next === null) {
      Dialog.alert(
        gt("Too many folders"),
        gt("A project has at most {max} folders.", { max: PROJECT_TRACKED_FOLDERS_MAX }),
      );
      return;
    }
    void save({ track: folder });
  };

  return (
    <SettingsSection title={props.title} trailing={props.trailing}>
      {folders.map((folder) => (
        <ListRowLayout
          key={projectFolderRowKey(folder)}
          icon="folder"
          label={folder.name}
          description={
            folder.otherHost ? (folder.otherHost.label ?? gt("Unknown host")) : folder.path
          }
          detail={
            folder.state === "missing"
              ? gt("Missing", { $context: "folder state: not found on disk" })
              : undefined
          }
          accessory={
            folder.discovered === true ? undefined : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Remove {name} from the project", { name: folder.name })}
                disabled={!canEdit || isBusy}
                onPress={() => remove(folder)}
                className="rounded-full border border-border bg-card px-3 py-1.5 disabled:opacity-40"
              >
                <Text className="font-t3-medium text-xs text-danger-foreground">
                  <T context="verb, removes a folder from the project">Remove</T>
                </Text>
              </Pressable>
            )
          }
        />
      ))}
      {suggested.map((folder) => (
        <ListActionRow
          key={folder.path}
          icon="plus"
          label={gt("Add {name}", { name: folder.name })}
          description={folder.path}
          disabled={!canEdit || isBusy}
          onPress={() => add(folder)}
        />
      ))}
      {props.children}
    </SettingsSection>
  );
}

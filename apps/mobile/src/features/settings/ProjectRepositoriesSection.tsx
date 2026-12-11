import { keepEqual } from "@solus/client-core/keep-equal";
import type { Project, ProjectFolderSuggestion } from "@solus/contracts/projects";
import { useListened } from "@solus-mobile/app/app-context";
import {
  projectFolderSection,
  type ProjectFolderRow,
  type ProjectFolderSection,
} from "@solus-mobile/features/settings/lib/project-folder-section";
import { settle } from "@solus-mobile/lib/settle";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { solus } from "../../runtime";
import { SettingsSection } from "./components/SettingsSection";

function useProjectFolderSection(solusProjectId: string, hostId: string): ProjectFolderSection {
  const shown = useRef<{
    readonly solusProjectId: string;
    readonly hostId: string;
    readonly revision: number;
    readonly section: ProjectFolderSection;
  } | null>(null);
  return useListened(solus.projects.changes, () => {
    const held = shown.current;
    const isSame = held?.solusProjectId === solusProjectId && held.hostId === hostId;
    const revision = solus.projects.revision;
    if (held && isSame && held.revision === revision) return held.section;
    const next = projectFolderSection(solus.projects.membersOf(solusProjectId), hostId);
    const section = held && isSame ? keepEqual(next, held.section) : next;
    shown.current = { solusProjectId, hostId, revision, section };
    return section;
  });
}

export function ProjectRepositoriesSection(props: {
  readonly member: { readonly environmentId: string };
  readonly solusProjectId: string;
  readonly title: string;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { solusProjectId } = props;
  const hostId = props.member.environmentId;
  const gt = useGT();
  const canEdit = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.use"),
  );
  useEffect(() => {
    if (canEdit) return solus.projects.watchMembers(solusProjectId);
  }, [canEdit, solusProjectId]);
  const section = useProjectFolderSection(solusProjectId, hostId);
  const [isSaving, setIsSaving] = useState(false);
  const isBusy = isSaving || (canEdit && section.isLoading);

  const save = async (change: () => Promise<Project>) => {
    setIsSaving(true);
    const result = await settle(() => {
      if (!solus.connections.may(hostId, "host.use"))
        throw new Error("This connection can no longer make this change.");
      return change();
    });
    setIsSaving(false);
    if (!result.ok)
      Dialog.alert(
        gt("Failed to update repositories"),
        result.error instanceof Error ? result.error.message : gt("An error occurred."),
      );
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
      onConfirm: () =>
        void save(() => {
          if (!folder.otherHost && !solus.projects.hostOf(hostId)?.isReady)
            throw new Error("This host is not ready. Wait until it is connected, then try again.");
          return solus.projects.removeRoot(solusProjectId, folder);
        }),
    });

  const add = (folder: ProjectFolderSuggestion) =>
    void save(() => solus.projects.addRoot(solusProjectId, { hostId, path: folder.path }));

  return (
    <SettingsSection title={props.title} trailing={props.trailing}>
      {section.rows.map((folder) => (
        <ListRowLayout
          key={folder.key}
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
            folder.isFound ? undefined : (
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
      {section.suggestions.map((folder) => (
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

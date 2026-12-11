import type { HostRow } from "@solus-mobile/features/workspace/host-rows";

import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { m, type MessageResolver } from "../../i18n/messages";

const byLabel = (left: { readonly label: string }, right: { readonly label: string }) =>
  left.label < right.label ? -1 : left.label > right.label ? 1 : 0;

export function listFilterHosts(rows: readonly HostRow[]): readonly HostRow[] {
  return [...rows].sort(byLabel);
}

export interface ListFilterMenuFolderGroup {
  readonly key: string;
  readonly label: string;
}

export function buildListFilterMenuItems(
  props: {
    readonly hosts: ReadonlyArray<Pick<HostRow, "hostId" | "label">>;
    readonly folderGroups: ReadonlyArray<ListFilterMenuFolderGroup>;
    readonly selectedHostId: string | null;
    readonly selectedFolderGroupKey: string | null;
    readonly onHostChange: (hostId: string | null) => void;
    readonly onFolderGroupChange: (key: string | null) => void;
    readonly onAddProject?: () => void;
  },
  resolve: MessageResolver = m,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    {
      id: "environment",
      title: resolve(msg("Environment", { $context: "filter menu heading" })),
      items: [
        {
          id: "environment:all",
          title: resolve(msg("All environments")),
          subtitle: resolve(msg("Show threads from every environment")),
          selected: props.selectedHostId === null,
          onPress: () => props.onHostChange(null),
        },
        ...props.hosts.map((host) => ({
          id: `environment:${host.hostId}`,
          title: host.label,
          selected: props.selectedHostId === host.hostId,
          onPress: () => props.onHostChange(host.hostId),
        })),
      ],
    },
  ];

  if (props.folderGroups.length > 0 || props.onAddProject) {
    const selected = props.folderGroups.find((group) => group.key === props.selectedFolderGroupKey);
    const groups = selected
      ? [selected, ...props.folderGroups.filter((group) => group !== selected)]
      : props.folderGroups;
    items.push({
      id: "project",
      title: resolve(msg("Project", { $context: "filter menu heading" })),
      items: [
        ...groups.map((group) => ({
          id: `project:${group.key}`,
          title: group.label,
          selected: props.selectedFolderGroupKey === group.key,
          onPress: () => props.onFolderGroupChange(group.key),
        })),
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          subtitle: resolve(msg("Show threads from every project")),
          selected: props.selectedFolderGroupKey === null,
          onPress: () => props.onFolderGroupChange(null),
        },
        ...(props.onAddProject ? [{
          id: "project:add",
          title: resolve(msg("Add project")),
          icon: "folder.badge.plus",
          onPress: props.onAddProject,
        }] : []),
      ],
    });
  }

  return items;
}

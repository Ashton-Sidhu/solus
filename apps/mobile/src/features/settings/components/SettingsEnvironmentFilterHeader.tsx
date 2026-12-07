import { useHostDisplay } from "../../../solus/use-host-display";
import { useGT } from "gt-react-native";


import type { AppBarMenu } from "../../../components/ui/AppBar.types";

import { useSolusSettingsFilter } from "../settings-environment-filter";

export function useSettingsEnvironmentMenu(): AppBarMenu {
  const display = useHostDisplay();
  const gt = useGT();
  const {
    availableTargets,
    selectedTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
  } = useSolusSettingsFilter();
  return {
    title: gt("Filter settings environments and projects"),
    icon:
      selectedIds === null && selectedProjectKey === null
        ? "line.3.horizontal.decrease"
        : "line.3.horizontal.decrease.circle.fill",
    items: [
      {
        id: "environments",
        title:
          selectedIds === null
            ? gt("All environments")
            : gt("{count, plural, one {{count} environment} other {{count} environments}}", {
                count: selectedTargets.length,
              }),
        items: [
          {
            id: "all",
            title: gt("All connected environments"),
            selected: selectedIds === null,
            onPress: selectAll,
          },
          ...display.rows(availableTargets, (host) => host.environmentId).map((entry) => ({
            id: `environment:${entry.environmentId}`,
            title: entry.environmentLabel,
            icon: "desktopcomputer",
            subtitle: entry.displayUrl ?? undefined,
            selected: selectedIds === null || selectedIds.has(entry.environmentId),
            onPress: () => toggleEnvironment(entry.environmentId),
          })),
        ],
      },
      {
        id: "projects",
        title:
          selectableProjectGroups.find((group) => group.key === selectedProjectKey)?.label ??
          (selectedProjectKey === null ? gt("All projects") : gt("Unavailable project")),
        items: [
          {
            id: "project:all",
            title: gt("All projects"),
            selected: selectedProjectKey === null,
            onPress: () => selectProject(null),
          },
          ...selectableProjectGroups.map((group) => ({
            id: `project:${group.key}`,
            title: group.archived
              ? gt("{project} · Archived", { project: group.label })
              : group.label,
            selected: selectedProjectKey === group.key,
            onPress: () => selectProject(group.key),
          })),
        ],
      },
    ],
  };
}

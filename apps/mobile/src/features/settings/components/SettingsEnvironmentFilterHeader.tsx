import { useHostDisplay } from "../../../lib/use-host-display";
import { useGT } from "gt-react-native";


import type { AppBarMenu } from "../../../components/ui/AppBar.types";

import { useSolusSettingsFilter } from "../settings-environment-filter";

export function useSettingsEnvironmentMenu(): AppBarMenu {
  const display = useHostDisplay();
  const gt = useGT();
  const {
    availableHosts,
    selectedHosts,
    selectedIds,
    selectAll,
    toggleHost,
    selectableFolders,
    selectedFolderKey,
    selectFolder,
  } = useSolusSettingsFilter();
  return {
    title: gt("Filter settings environments and projects"),
    icon:
      selectedIds === null && selectedFolderKey === null
        ? "line.3.horizontal.decrease"
        : "line.3.horizontal.decrease.circle.fill",
    items: [
      {
        id: "environments",
        title:
          selectedIds === null
            ? gt("All environments")
            : gt("{count, plural, one {{count} environment} other {{count} environments}}", {
                count: selectedHosts.length,
              }),
        items: [
          {
            id: "all",
            title: gt("All connected environments"),
            selected: selectedIds === null,
            onPress: selectAll,
          },
          ...display.rows(availableHosts, (host) => host.hostId).map((host) => ({
            id: `environment:${host.hostId}`,
            title: host.hostName,
            icon: "desktopcomputer",
            subtitle: host.address || undefined,
            selected: selectedIds === null || selectedIds.has(host.hostId),
            onPress: () => toggleHost(host.hostId),
          })),
        ],
      },
      {
        id: "projects",
        title:
          selectableFolders.find((folder) => folder.key === selectedFolderKey)?.folderName ??
          (selectedFolderKey === null ? gt("All projects") : gt("Unavailable project")),
        items: [
          {
            id: "project:all",
            title: gt("All projects"),
            selected: selectedFolderKey === null,
            onPress: () => selectFolder(null),
          },
          ...selectableFolders.map((folder) => ({
            id: `project:${folder.key}`,
            title: folder.folderName,
            selected: selectedFolderKey === folder.key,
            onPress: () => selectFolder(folder.key),
          })),
        ],
      },
    ],
  };
}

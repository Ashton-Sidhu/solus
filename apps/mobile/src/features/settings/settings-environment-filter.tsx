import { useListened } from "@solus-mobile/app/app-context";
import { isHomeFolder } from "@solus-mobile/features/workspace/folder-choices";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";

import { solus } from "../../runtime";
import { folderChoices, hostRows } from "../layout/workspace/host-stores";
import { toggleSettingsHost } from "./settings-environment-filter.logic";

export interface SettingsHost {
  readonly hostId: string;
  readonly hostName: string;
  readonly address: string;
}

export interface SettingsFolder {
  readonly key: string;
  readonly hostId: string;
  readonly folderPath: string;
  readonly folderName: string;
}

interface SettingsEnvironmentSelection {
  readonly selectedIds: ReadonlySet<string> | null;
  readonly selectedFolderKey: string | null;
  readonly setSelectedIds: Dispatch<SetStateAction<ReadonlySet<string> | null>>;
  readonly selectFolder: (folderKey: string | null) => void;
}

const SettingsEnvironmentSelectionContext = createContext<SettingsEnvironmentSelection | null>(
  null,
);

export function SettingsEnvironmentFilterProvider(props: {
  readonly open: boolean;
  readonly children: ReactNode;
}) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string> | null>(null);
  const [selectedFolderKey, selectFolder] = useState<string | null>(null);
  if (!props.open && (selectedIds !== null || selectedFolderKey !== null)) {
    setSelectedIds(null);
    selectFolder(null);
  }
  const settingsHostId = props.open && selectedIds?.size === 1 ? [...selectedIds][0]! : null;
  useEffect(() => {
    solus.personal.showSettingsHost(settingsHostId);
  }, [settingsHostId]);
  const value = { selectedIds, selectedFolderKey, setSelectedIds, selectFolder };
  return (
    <SettingsEnvironmentSelectionContext value={value}>
      {props.children}
    </SettingsEnvironmentSelectionContext>
  );
}

export function useSolusSettingsFilter() {
  const scope = useContext(SettingsEnvironmentSelectionContext);
  if (!scope) throw new Error("Settings environment filter provider is missing.");
  const rows = useListened(hostRows.changes, hostRows.rows);
  const choices = useListened(folderChoices.changes, folderChoices.choices);
  const knownHostIds = useMemo(() => rows.map((row) => row.hostId), [rows]);
  const availableHosts = useMemo(
    () =>
      rows
        .filter((row) => row.readiness === "ready")
        .map(
          (row): SettingsHost => ({
            hostId: row.hostId,
            hostName: row.label,
            address: row.address,
          }),
        ),
    [rows],
  );
  const folders = useMemo(
    () =>
      choices
        .filter((choice) => !isHomeFolder(choice))
        .map(
          (choice): SettingsFolder => ({
            key: choice.key,
            hostId: choice.hostId,
            folderPath: choice.folder.path,
            folderName: choice.folder.folderName,
          }),
        ),
    [choices],
  );
  const selectedHosts = availableHosts.filter(
    (host) => !scope.selectedIds || scope.selectedIds.has(host.hostId),
  );
  const selectableFolders = folders.filter((folder) =>
    selectedHosts.some((host) => host.hostId === folder.hostId),
  );
  const folder = selectableFolders.find((entry) => entry.key === scope.selectedFolderKey);
  const scopedHosts =
    scope.selectedFolderKey === null
      ? selectedHosts
      : selectedHosts.filter((host) => host.hostId === folder?.hostId);
  return {
    selectedIds: scope.selectedIds,
    selectedFolderKey: scope.selectedFolderKey,
    selectFolder: scope.selectFolder,
    availableHosts,
    selectedHosts,
    folders,
    selectableFolders,
    scopedHosts,
    selectedFolders: folder ? [folder] : [],
    selectAll: () => scope.setSelectedIds(null),
    toggleHost: (hostId: string) =>
      scope.setSelectedIds((current) =>
        toggleSettingsHost(
          current,
          availableHosts.map((host) => host.hostId),
          hostId,
          knownHostIds,
        ),
      ),
  };
}

import { Alert } from "react-native";
import type { FolderEntry } from "@solus/contracts/types";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { Note, useSettingsAction } from "../SettingsFeedback";
import { useHostRead } from "../use-host-settings-read";

/** Project folders that are not on the disk of the host now. They stay in Solus until a person removes them. */
export function MissingFolders({ hostId, hostName }: { hostId: string; hostName: string }) {
  const state = useHostRead(solus.settingsReads.missingFolders, hostId, null);
  const { run, busy } = useSettingsAction(state.refresh);
  if (!state.data?.length) return null;

  const confirmRemove = (folder: FolderEntry) =>
    Alert.alert(`Remove ${folder.folderName} from projects?`, folder.path, [
      { text: "Cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => void run(() => state.api!.untrackProject(folder.path)),
      },
    ]);

  return (
    <SettingsSection title={`Folders not found on ${hostName}`}>
      <Note>
        Solus shows these projects again when their folders are back, for example when you connect
        their drive.
      </Note>
      {state.data.map((folder) => (
        <SettingsRow
          key={folder.path}
          icon="trash"
          label={`Remove ${folder.folderName}`}
          value={folder.path}
          valuePosition="below"
          disabled={!state.api || busy}
          onPress={() => confirmRemove(folder)}
        />
      ))}
    </SettingsSection>
  );
}

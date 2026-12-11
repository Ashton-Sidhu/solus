import { isChat } from "@solus/contracts/chat";
import { lastSessionFolderPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";

import { solus } from "../../runtime";

export function useRememberThreadProject(
  folder: { readonly environmentId: string; readonly id: string; readonly workspaceRoot: string } | null,
) {
  const hostId = folder?.environmentId;
  const folderPath = folder?.id;
  const remember = folder !== null && folder.workspaceRoot !== "~" && !isChat(folder.workspaceRoot);

  useFocusEffect(
    useCallback(() => {
      if (!remember || !hostId || !folderPath) return;
      solus.devicePreferences.set(lastSessionFolderPreference, { hostId, folderPath });
    }, [hostId, folderPath, remember]),
  );
}

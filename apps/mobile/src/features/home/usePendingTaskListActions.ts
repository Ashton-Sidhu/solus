import * as Dialog from "../../components/ui/Dialog";
import { msg } from "gt-react-native";
import { useCallback } from "react";

import { m } from "../../i18n/messages";

import { clearComposerDraftContent } from "../threads/composer-drafts";
import { readPendingDraftTitle, type PendingDraftTask } from "./pending-draft-tasks";
import { withThreadDismissal } from "./thread-dismissal";

export function usePendingTaskListActions(
  selectThreadRoute: (params: ReactNavigation.RootParamList["Thread"]) => void,
): {
  readonly openPendingTask: (pendingTask: PendingDraftTask) => void;
  readonly confirmDeletePendingTask: (pendingTask: PendingDraftTask) => void;
} {
  const openPendingTask = useCallback(
    (pendingTask: PendingDraftTask) => {
      selectThreadRoute({
        draft: {
          environmentId: pendingTask.hostId,
          projectId: pendingTask.folderPath,
          draftId: pendingTask.draftKey,
        },
      });
    },
    [selectThreadRoute],
  );

  const confirmDeletePendingTask = useCallback((pendingTask: PendingDraftTask) => {
    Dialog.alert(
      m(msg("Discard draft?")),
      m(msg("“{title}” will be removed.", { title: readPendingDraftTitle(pendingTask) })),
      [
        { text: m(msg("Cancel")), style: "cancel" },
        {
          text: m(msg("Discard", { $context: "verb, discards a draft" })),
          style: "destructive",
          onPress: () => {
            void withThreadDismissal(
              pendingTask.key,
              async () =>
                clearComposerDraftContent(pendingTask.draftKey, {
                  clearModelSelection: true,
                  clearWorkspaceSelection: true,
                }),
              () => true,
            );
          },
        },
      ],
    );
  }, []);

  return { openPendingTask, confirmDeletePendingTask };
}

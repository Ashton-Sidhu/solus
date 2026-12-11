import { isChat } from "@solus/contracts/chat";

export interface NewTaskFolderDefaults {
  readonly canChooseWorkspace: boolean;
  readonly defaultMode: "local" | "worktree";
  readonly startFromOrigin: boolean;
}

const FOLDER_DEFAULTS: NewTaskFolderDefaults = {
  canChooseWorkspace: true,
  defaultMode: "local",
  startFromOrigin: true,
};

const CHAT_DEFAULTS: NewTaskFolderDefaults = { ...FOLDER_DEFAULTS, canChooseWorkspace: false };

export function newTaskFolderDefaults(folderPath: string): NewTaskFolderDefaults {
  return isChat(folderPath) ? CHAT_DEFAULTS : FOLDER_DEFAULTS;
}

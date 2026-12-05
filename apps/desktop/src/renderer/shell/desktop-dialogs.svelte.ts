import type { IpcContext } from "@solus/contracts/types";

export class DesktopDialogs {
  commandPaletteOpen = $state(false);
  portForwards = $state<{ preferredHostId: string } | null>(null);
  projectSearchOpen = $state(false);
  goToFileOpen = $state(false);
  paletteGitTarget = $state<{
    tabId: string;
    ctx: IpcContext;
    projectRoot: string | null;
  } | null>(null);
  hasWarmedDialogs = $state(false);
  hasMountedShareDialog = $state(false);
  localGitIdentity = $state<{ name: string; email: string } | null>(null);
  paletteInitialPage = $state<{ id: string; title: string } | null>(null);
}

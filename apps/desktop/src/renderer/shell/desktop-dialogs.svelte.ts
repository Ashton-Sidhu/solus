export class DesktopDialogs {
  commandPaletteOpen = $state(false);
  portForwards = $state<{ preferredHostId: string } | null>(null);
  projectSearchOpen = $state(false);
  goToFileOpen = $state(false);
  hasWarmedDialogs = $state(false);
  hasMountedShareDialog = $state(false);
  localGitIdentity = $state<{ name: string; email: string } | null>(null);
  paletteInitialPage = $state<{ id: string; title: string } | null>(null);
}

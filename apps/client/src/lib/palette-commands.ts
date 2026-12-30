import { Building2 as OrganizationIcon, LibraryBig as LibraryIcon, Workflow as WorkflowIcon } from "@lucide/svelte";
import { GitPullRequestIcon, IssueOpenedIcon } from "@solus/workspace-ui/components/ui/octicons";
import type { Command } from "@solus/workspace-ui/components/command-palette/lib/commands";
import { newChatCommand } from "@solus/workspace-ui/components/command-palette/lib/new-chat-command";
import { workReviewPaletteCommands } from "@solus/workspace-ui/components/work/lib/work-review-commands";
import { saveFileAsWorkCommands } from "@solus/workspace-ui/components/files/lib/save-file-as-work";
import { artifactsPaletteCommands } from "@solus/workspace-ui/components/session/artifacts/lib/artifacts-commands";
import { appsPaletteCommands } from "@solus/workspace-ui/components/app/lib/app-commands";
import { mcpPlaceCommands } from "@solus/workspace-ui/components/settings/lib/mcp-place-commands";
import { updateAllPaletteCommands } from "@solus/workspace-ui/contexts/updates/update-all-commands";
import { addOverSshPaletteCommand } from "@solus/workspace-ui/components/servers/lib/add-over-ssh-commands";
import { addWslDistroPaletteCommands } from "@solus/workspace-ui/components/servers/lib/add-wsl-distro-commands";
import { fleetPaletteCommands } from "@solus/workspace-ui/components/fleet/fleet-commands";
import { sharingAccessRoute } from "@solus/workspace-ui/components/connections/lib/sharing-access";
import { deviceCommands } from "@solus/workspace-ui/components/devices/lib/device-entry";
import { sidebarViewCommand } from "@solus/workspace-ui/components/session/lib/sidebar-view-command";
import { themeCommands } from "@solus/workspace-ui/components/settings/lib/theme-commands";
import { mcpCommands, settingsOwnerCommands, sharingAccessCommands, skillCommands, vaultCommands, webhookCommands } from "@solus/workspace-ui/components/settings/lib/settings-commands";
import { repositoryCommands } from "@solus/workspace-ui/components/project-panel/lib/repository-commands";
import { projectCommands } from "@solus/workspace-ui/components/projects/lib/project-commands";
import { continueOnHostCommands } from "@solus/workspace-ui/components/servers/lib/continue-on-host-commands";
import { browserRecordingCommands } from "@solus/workspace-ui/components/browser/lib/recording-actions";
import type { ReviewPrPalette } from "@solus/workspace-ui/components/pr-review/lib/review-pr-palette.svelte";
import type { createProjectPicker } from "@solus/workspace-ui/components/servers/project-picker.svelte";
import { checkHostUpdates } from "@solus/workspace-ui/contexts/updates/check-all-updates";
import { comboHint } from "@solus/workspace-ui/lib/keybindings/manifest";
import { serversStore, sharesStore, type ShareDialogTarget, type WorkspaceContext } from "@solus/workspace-ui/contexts";

export interface WebPaletteDeps {
  session: WorkspaceContext;
  settings: Parameters<typeof sidebarViewCommand>[0];
  projectPicker: ReturnType<typeof createProjectPicker>;
  composerSourceId: () => string | undefined;
  shareTarget: () => ShareDialogTarget | null;
  reviewPr: ReviewPrPalette;
}

export function webPaletteCommands(deps: WebPaletteDeps): Command[] {
  const { session } = deps;
  const shareTarget = deps.shareTarget();
  return [
  ...workReviewPaletteCommands(session),
  ...saveFileAsWorkCommands(session),
  ...(shareTarget ? [{
    id: "share-session", label: "Share…", group: "General",
    hint: comboHint("global.share"), keywords: ["share", "access", "link", "team", "guest"],
    run: () => sharesStore.open(shareTarget),
  }] : []),
  ...(serversStore.organizations.length > 0 ? [{
    id: "switch-organization", label: "Switch organization…", group: "General", icon: OrganizationIcon,
    hint: comboHint("global.switch-organization"), keywords: ["organization", "org", "team", "workspace", "cloud"],
    children: serversStore.organizations.map((organization) => ({
      id: `switch-organization:${organization.organizationId}`,
      label: organization.name,
      group: "Organizations",
      icon: OrganizationIcon,
      hint: organization.isActive ? "Active" : undefined,
      keywords: ["organization", "org", organization.organizationId],
      run: () => serversStore.selectOrganization(organization.organizationId),
    })),
  }] : []),
  {
    id: 'check-for-updates', label: 'Check for updates', group: 'General',
    hint: comboHint('global.check-for-updates'), keywords: ['update', 'version', 'provider'],
    run: () => void checkHostUpdates(),
  },
  ...updateAllPaletteCommands(),
  addOverSshPaletteCommand(),
  ...addWslDistroPaletteCommands(() => session.showSettings("api-access", "palette")),
  ...fleetPaletteCommands(() => session.showSettings("api-access", "palette"), (serverId) => session.router.navigate(sharingAccessRoute(serverId), { replace: false })),
  {
    id: "open-project",
    label: "Open project…",
    group: "General",
    hint: comboHint("global.select-project"),
    keywords: ["folder", "directory", "repository", "host"],
    run: () => deps.projectPicker.startOpenProject({ tabId: deps.composerSourceId(), source: "palette" }),
  },
  {
    id: "new-project",
    label: "New project…",
    group: "General",
    keywords: ["create", "folder", "start", "empty", "git init", "website", "app"],
    run: () => deps.projectPicker.startOpenProject({ tabId: deps.composerSourceId(), source: "new" }),
  },
  {
    id: "new-session",
    label: "New session",
    group: "General",
    hint: comboHint("global.new-session"),
    keywords: ["create", "chat", "tab"],
    run: () => session.drafts.openSessionDraft({ freshTask: true, via: "palette" }),
  },
  newChatCommand(session),
  ...continueOnHostCommands(session),
  {
    id: "workspace",
    label: "Open workspace",
    group: "View",
    icon: LibraryIcon,
    hint: comboHint("global.toggle-workspace"),
    keywords: ["works", "documents", "folio"],
    run: () => session.toggleFolio("palette"),
  },
  {
    id: "tasks",
    label: "Open issues",
    group: "View",
    icon: IssueOpenedIcon,
    keywords: ["board", "todo", "issues"],
    run: () => session.openTasks(),
  },
  {
    id: "pull-requests",
    label: "Open pull requests",
    group: "View",
    icon: GitPullRequestIcon,
    keywords: ["pr", "review", "github"],
    run: () => session.openPrs(),
  },
  ...(deps.reviewPr.command ? [deps.reviewPr.command] : []),
  {
    id: "notifications",
    label: "Open notifications",
    group: "View",
    hint: comboHint("global.toggle-notifications"),
    keywords: ["inbox", "assigned", "review request", "mentions", "alerts"],
    run: () => session.openNotifications("palette"),
  },
  {
    id: "automations",
    label: "Open automations",
    group: "View",
    icon: WorkflowIcon,
    keywords: ["schedule", "recurring", "cron"],
    run: () => session.openAutomations(),
  },
  {
    id: "browser",
    label: "Open browser",
    group: "View",
    hint: comboHint("global.toggle-browser"),
    keywords: ["web", "viewport", "device"],
    run: () => session.openBrowser(),
  },
  ...browserRecordingCommands(session),
  ...deviceCommands(session),
  ...artifactsPaletteCommands(session),
  ...appsPaletteCommands(session),
  ...settingsOwnerCommands(session),
  sidebarViewCommand(deps.settings),
  ...themeCommands(session),
  ...webhookCommands(session),
  ...vaultCommands(session),
  ...sharingAccessCommands(session),
  ...projectCommands(session),
  ...repositoryCommands(session),
  ...skillCommands(session),
  ...mcpCommands(session),
  ...mcpPlaceCommands(session),
  {
    id: "settings",
    label: "Settings",
    group: "General",
    keywords: ["preferences", "configuration"],
    run: () => session.showSettings("general", "palette"),
  },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    group: "General",
    keywords: ["keybindings", "keys"],
    run: () => session.showSettings("keybindings", "palette"),
  },
  ];
}

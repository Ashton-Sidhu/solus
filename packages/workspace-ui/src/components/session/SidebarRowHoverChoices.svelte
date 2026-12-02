<script lang="ts">
  import {
    AlarmClock as LifecycleIcon,
    Bot as AgentIcon,
    CalendarClock as CreatedIcon,
    Check as CompleteIcon,
    CircleDot as StatusIcon,
    CircleStop as StopIcon,
    Columns2 as BesideIcon,
    Ellipsis as MoreIcon,
    Folder as ProjectIcon,
    FolderOpen as PathIcon,
    GitBranch as BranchIcon,
    GitFork as ForkIcon,
    GitPullRequest as PullRequestIcon,
    Laptop as HostIcon,
    Mail as UnreadIcon,
    Moon as SnoozeIcon,
    Pencil as RenameIcon,
    Pin as PinIcon,
    Sun as WakeIcon,
    Undo2 as ReopenIcon,
    User as OwnerIcon,
    X as ArchiveIcon,
  } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import TaskIcon from "../ui/TaskIcon.svelte";
  import SidebarRowChoiceLanes from "./SidebarRowChoiceLanes.svelte";
  import {
    SIDEBAR_ROW_ACTIONS,
    SIDEBAR_TOOLTIP_ITEMS,
    sidebarRowActionsOf,
    sidebarTooltipItemsOf,
    storedSidebarRowChoices,
    type SidebarRowActionId,
    type SidebarTooltipItemId,
  } from "./lib/sidebar-row-hover";

  /**
   * What a session row shows under the pointer, in the Session rows dialog:
   * its hover actions and the lines of its tooltip, each a lane of the items
   * that show, in order, and a lane of the hidden ones. The preview's rows
   * show both on hover.
   */
  const settings = getSettingsContext();
  const actions = $derived(sidebarRowActionsOf(settings.sidebarRowActions));
  const tooltipItems = $derived(sidebarTooltipItemsOf(settings.sidebarTooltipItems));

  type Icon = Component<{ size?: number; class?: string }>;
  const ACTION_ICONS = {
    pin: PinIcon,
    snooze: SnoozeIcon,
    wake: WakeIcon,
    complete: CompleteIcon,
    reopen: ReopenIcon,
    archive: ArchiveIcon,
    rename: RenameIcon,
    markUnread: UnreadIcon,
    stop: StopIcon,
    openBeside: BesideIcon,
    fork: ForkIcon,
    more: MoreIcon,
  } satisfies Record<SidebarRowActionId, Icon>;
  const TOOLTIP_ICONS = {
    project: ProjectIcon,
    task: TaskIcon,
    agent: AgentIcon,
    host: HostIcon,
    branch: BranchIcon,
    status: StatusIcon,
    lifecycle: LifecycleIcon,
    pullRequest: PullRequestIcon,
    owner: OwnerIcon,
    path: PathIcon,
    created: CreatedIcon,
  } satisfies Record<SidebarTooltipItemId, Icon>;

  const actionLabel = (id: SidebarRowActionId) => SIDEBAR_ROW_ACTIONS.find((item) => item.id === id)?.label ?? id;
  const tooltipLabel = (id: SidebarTooltipItemId) => SIDEBAR_TOOLTIP_ITEMS.find((item) => item.id === id)?.label ?? id;
</script>

<SidebarRowChoiceLanes
  id="sidebar-row-actions"
  title="Hover actions"
  hint="Drag to order · click to show or hide"
  choices={actions}
  labelOf={actionLabel}
  iconOf={(id) => ACTION_ICONS[id]}
  onChange={(next) => settings.setPersonal("sidebarRowActions", storedSidebarRowChoices(SIDEBAR_ROW_ACTIONS, next))}
  note="A row offers what fits its state: Snooze or Wake, Mark done or Reopen. Every action is also on the row's menu, and an open conversation shows Wake now or Reopen under its last turn."
/>

<SidebarRowChoiceLanes
  id="sidebar-row-tooltip"
  title="Tooltip"
  hint="Lines under the title, in order"
  choices={tooltipItems}
  labelOf={tooltipLabel}
  iconOf={(id) => TOOLTIP_ICONS[id]}
  onChange={(next) => settings.setPersonal("sidebarTooltipItems", storedSidebarRowChoices(SIDEBAR_TOOLTIP_ITEMS, next))}
/>

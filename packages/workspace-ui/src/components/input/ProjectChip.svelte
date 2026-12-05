<script lang="ts">
  import {
    Check as CheckIcon,
    ChevronRight as StepIcon,
    FolderGit2 as CodebaseIcon,
    Layers as LayersIcon,
    FolderOpen as FolderOpenIcon,
    MessageCircle as ChatIcon,
    Plus as PlusIcon,
  } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import {
    codebasesStore,
    getSettingsContext,
    getSurfaceContext,
    hasSurfaceContext,
    serversStore,
    projectsStore,
    type ProjectRef,
  } from "../../contexts";
  import { itemsInScope, projectListStore } from "../../contexts/project-list";
  import { folderPickerRows, pickerRows, type PickerRow } from "./lib/picker-projects";
  import { isChat, NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
  import type { Place, RunConfig } from "@solus/contracts/types";
  import type { Codebase } from "@solus/contracts/codebases";
  import { comboHint } from "../../lib/keybindings/manifest";
  import * as TooltipUI from "../ui/tooltip";
  import * as Popover from "../ui/popover";
  import * as Command from "../ui/command";
  import { Button } from "../ui/button";
  import ProjectRowAction from "../ui/ProjectRowAction.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import { MenuSearch } from "../ui/menu";
  import { matchesSearch } from "../../lib/search-match";
  import {
    projectChipOptions,
    type ProjectChipOption,
  } from "./lib/project-chip-options";
  import { untrack } from "svelte";
  import {
    chipAtRest,
    chipHint,
    codebaseChipOptions,
    codebaseChoiceStep,
    codebaseTooltip,
    marksProjectRow,
    type CodebaseChipOption,
    type CodebaseChipRoot,
  } from "./lib/codebase-choice";
  import { membersOnHost } from "../../contexts/codebases/host-members";
  import { sameHostPath } from "@solus/contracts/host-path";
  import CodebaseBadge from "../codebases/CodebaseBadge.svelte";
  import CodebaseTooltip from "./CodebaseTooltip.svelte";
  import { codebaseOf, isDispatch, projectHome, projectRoot, refusesCodebase, runHost, homeHost } from "../../contexts/workspace/run-location";

  interface Props {
    run: RunConfig;
    projectDir: string;
    label: string;
    onSelect: (checkout: ProjectRef) => void;
    onBrowse?: () => void;
    onNewProject?: () => void;
    onDismiss: () => void;
    open?: boolean;
    anchor?: HTMLElement | null;
    anchorSide?: "top" | "bottom";
    onAllProjects?: () => void;
    onSelectCodebase?: (choice: { codebaseId: string | null; root?: Place }) => void;
  }
  let {
    run,
    projectDir,
    label,
    onSelect,
    onBrowse,
    onNewProject,
    onDismiss,
    open = $bindable(false),
    anchor = null,
    anchorSide = "bottom",
    onAllProjects,
    onSelectCodebase,
  }: Props = $props();

  const hostId = $derived(projectRoot(run) ? homeHost(run) : runHost(run));
  const selectedHostId = $derived(runHost(run));
  const inChat = $derived(isChat(projectDir));
  const currentKey = $derived(projectsStore.projectKeyFor(hostId, projectDir));
  const currentFolder = $derived.by((): ProjectChipOption | null => {
    const offersCurrent = !!projectDir && projectDir !== "~" && !inChat
      && !(onSelectCodebase && codebasesStore.codebasesOfFolder({ serverId: hostId, path: projectDir }).length > 0);
    return offersCurrent ? { key: currentKey, label, checkout: { serverId: hostId, projectRoot: projectDir }, hostLabel: null } : null;
  });
  const isOnline = (serverId: string) => serversStore.readinessFor(serverId).readiness === "ready";
  const hostLabelOf = (serverId: string) => serversStore.hostFor(serverId)?.label ?? serverId;

  const codebaseId = $derived(codebaseOf(run));
  const projectOnRunHost = $derived(
    projectDir && projectDir !== "~" && !inChat && !isDispatch(run) ? projectDir : null,
  );
  function repositoriesIn(id: string, root: CodebaseChipRoot): string[] | null {
    const read = membersOnHost(codebasesStore.membersOf(id), root.serverId);
    if (!read.isRead) return null;
    return read.members
      .filter((member) => member.discovered && member.state === "git" && sameHostPath(member.rootPath, root.path))
      .map((member) => member.path);
  }
  const chipRun = $derived({ serverId: selectedHostId, projectPath: projectOnRunHost, codebaseId });
  function codebaseOption(codebase: Codebase): CodebaseChipOption | null {
    return codebaseChipOptions([codebase], chipRun, (installationId) => codebasesStore.hostOf(installationId), repositoriesIn)[0] ?? null;
  }
  const currentCodebase = $derived(onSelectCodebase && codebaseId ? codebasesStore.codebaseOf(codebaseId) : undefined);
  const currentOption = $derived(currentCodebase ? codebaseOption(currentCodebase) ?? undefined : undefined);
  const chip = $derived(
    chipAtRest(label, currentCodebase, {
      holding: onSelectCodebase && projectOnRunHost ? codebasesStore.codebasesOfFolder({ serverId: selectedHostId, path: projectOnRunHost }) : [],
      refuses: refusesCodebase(run),
    }),
  );
  const hint = $derived(chipHint(chip, { folder: label, host: serversStore.hostFor(hostId)?.label ?? hostId }));
  const offersNoCodebase = $derived(!!codebaseId);

  let tooltipOpen = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let query = $state("");
  const settings = getSettingsContext();
  const workspace = hasSurfaceContext() ? getSurfaceContext().workspace : null;
  const rows = $derived.by((): PickerRow[] => {
    if (!open) return [];
    if (!onSelectCodebase) return folderPickerRows(projectChipOptions(projectsStore.logicalProjects(), selectedHostId, isOnline, hostLabelOf, currentFolder), query);
    return pickerRows(
      itemsInScope(projectListStore.items, "yours", settings.pinnedProjectIds, projectListStore.teams),
      settings.pinnedProjectIds,
      {
        codebaseOption,
        lastUsedAt: (item) => projectListStore.lastUsedAt(item),
        folderOption: (folder) => projectChipOptions([folder], selectedHostId, isOnline, hostLabelOf)[0] ?? null,
      },
      currentFolder,
      query,
    );
  });
  const showsNoCodebase = $derived(offersNoCodebase && matchesSearch("no project", query));

  $effect(() => {
    if (open && onSelectCodebase) return projectListStore.watch();
  });

  function openProjectPage(projectId: string) {
    open = false;
    workspace?.router.navigate({ name: "projects", params: { projectId } });
  }
  let commandEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (!open) return;
    tooltipOpen = false;
    query = "";
    void projectsStore.loadRecentProjects(hostId);
    if (onSelectCodebase) {
      untrack(() => {
        for (const codebase of codebasesStore.codebases) {
          if (codebase.roots.some((root) => root.container)) void codebasesStore.refreshMembers(codebase.id);
        }
      });
    }
  });

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault();
    if (!open) {
      if (onAllProjects) triggerEl?.focus();
      else onDismiss();
    }
  }

  function getTooltipOpen() {
    return tooltipOpen && !open;
  }

  function setTooltipOpen(next: boolean) {
    tooltipOpen = next && !open;
  }

  function activate(checkout: ProjectRef) {
    open = false;
    if (checkout.serverId === hostId && checkout.projectRoot === projectDir) {
      if (codebaseId) onSelectCodebase?.({ codebaseId: null });
      return;
    }
    onSelect(checkout);
  }

  function removeProject(project: ProjectChipOption) {
    void projectsStore.removeProject(project.key);
    focusSearch();
  }

  function openNewProjectFlow() {
    open = false;
    onNewProject?.();
  }

  function browse() {
    open = false;
    onBrowse?.();
  }

  function chooseCodebaseOption(option: CodebaseChipOption) {
    const step = codebaseChoiceStep(option);
    if (step.kind === "none") return;
    open = false;
    if (step.kind === "keep") {
      if (!option.isCurrent) onSelectCodebase?.({ codebaseId: option.id });
      return;
    }
    onSelectCodebase?.({ codebaseId: option.id, root: step.root });
  }

  function clearCodebase() {
    open = false;
    onSelectCodebase?.({ codebaseId: null });
  }

  function focusSearch() {
    commandEl?.querySelector<HTMLInputElement>("[data-slot=command-input]")?.focus();
  }

  function switchToChat() {
    open = false;
    onSelect({ serverId: selectedHostId, projectRoot: NEW_CHAT_DIRECTORY });
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <TooltipUI.Root
        bind:open={getTooltipOpen, setTooltipOpen}
        disabled={open}
      >
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            {#if onAllProjects}
              <button
                {...mergeProps(tooltipProps, props)}
                bind:this={triggerEl}
                type="button"
                aria-label="Settings project: {label}"
                class="inline-flex min-w-0 items-center gap-1.5 text-foreground underline decoration-dotted decoration-[color:var(--solus-text-tertiary)] underline-offset-[0.16em] hover:decoration-[color:var(--solus-text-secondary)] focus-visible:outline-2 focus-visible:outline-ring"
              >
                {#if projectDir}<ProjectFavicon projectKey={currentKey} class="size-4 shrink-0" />{/if}
                <span class="text-left whitespace-normal break-words">{label}</span>
              </button>
            {:else}
            <Button
              {...mergeProps(tooltipProps, props)}
              bind:ref={triggerEl}
              variant="ghost"
              class="group relative h-auto min-w-0 {chip.note ? 'max-w-60' : 'max-w-40'} shrink gap-1.5 overflow-hidden rounded-lg px-2 py-1 text-workspace-chrome font-medium transition-[background-color,color,scale] duration-[var(--duration-quick)] ease-(--ease-premium) active:scale-[0.96] focus-visible:outline-none focus-visible:ring-0 after:absolute after:left-0 after:top-1/2 after:h-10 after:w-full after:-translate-y-1/2 after:content-[''] {open
 ? 'bg-(--solus-surface-hover) text-(--solus-text-primary)'
 : 'text-(--solus-text-tertiary) hover:bg-[color-mix(in_srgb,var(--solus-surface-hover)_60%,transparent)] hover:text-(--solus-text-secondary) focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-secondary)'}"
            >
              {#if chip.kind === "codebase"}
                <span
                  class="flex shrink-0 transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {open
 ? 'opacity-100'
 : 'opacity-70'}"
                >
                  {#if currentOption}
                    <span class="inline-flex size-4"><CodebaseBadge mark={currentOption.mark} /></span>
                  {/if}
                </span>
              {:else}
                <ProjectFavicon
                  projectKey={inChat ? projectDir : currentKey}
                  class="size-4 shrink-0 text-(--solus-text-tertiary) transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {open
 ? 'opacity-100'
 : 'opacity-70'}"
                />
              {/if}
              <span class="truncate">{chip.name}</span>
              {#if chip.note}
                <span class="min-w-0 shrink-[4] truncate font-normal text-(--solus-text-tertiary)">{chip.note}</span>
              {/if}
            </Button>
            {/if}
          {/snippet}
        </TooltipUI.Trigger>
        {#if hint && !onAllProjects}
          <TooltipUI.Content class="max-w-72 flex-col items-start gap-0.5 py-1 text-left">
            <span class="flex max-w-full items-center gap-1">
              <span class="min-w-0 text-pretty">Change the project for this chat</span>
              {#if comboHint("global.select-project")}
                <kbd
                  class="shrink-0 rounded-[0.1875rem] bg-(--solus-surface-hover) px-[3px] py-px font-(family-name:--solus-code-font-family) text-xs font-medium leading-[1.3] text-(--solus-text-secondary) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--solus-text-primary)_6%,transparent)]"
                >{comboHint("global.select-project")}</kbd>
              {/if}
            </span>
            <span class="max-w-full truncate font-normal text-(--solus-text-tertiary)">{hint}</span>
          </TooltipUI.Content>
        {:else}
        <TooltipUI.Content
          value={{
            label: onAllProjects ? "Choose the settings project" : "Change the project for this chat",
            shortcut: comboHint("global.select-project"),
          }}
        />
        {/if}
      </TooltipUI.Root>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    data-solus-ui
    customAnchor={anchor ?? triggerEl}
    side={anchor ? anchorSide : onAllProjects ? "bottom" : "top"}
    align="start"
    sideOffset={6}
    collisionPadding={8}
    onCloseAutoFocus={handleCloseAutoFocus}
    class="menu-surface z-[10002] {onAllProjects ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-[288px]'} gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 [&_.menu-row]:text-workspace-chrome [&_[data-slot=command-input]]:text-workspace-chrome"
  >
    <Command.Root bind:ref={commandEl} shouldFilter={false}>
      <MenuSearch bind:value={query} placeholder="Search projects" />
      <Command.List class="max-h-[256px] overflow-y-auto p-1.5">
        <Command.Empty
          class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)"
        >
          No projects match
        </Command.Empty>
        {#if onAllProjects && matchesSearch("All projects", query)}
          <Command.Item value="All projects" data-menu-current={!projectDir ? "" : undefined} onSelect={() => { open = false; onAllProjects?.(); }}>
            <LayersIcon size={14} class="shrink-0" />
            <span class="flex-1">All projects</span>
            {#if !projectDir}<CheckIcon size={14} class="shrink-0 text-(--solus-accent)" />{/if}
          </Command.Item>
          <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>
        {/if}
        {#if rows.length > 0 || showsNoCodebase}
        <Command.Group heading="Your projects">
          {#each rows as row (row.key)}
          {#if row.kind === "codebase"}
            {@const codebase = row.option}
            {@const step = codebaseChoiceStep(codebase)}
            <TooltipUI.Root>
              <TooltipUI.Trigger>
                {#snippet child({ props: rowTooltipProps })}
                  <Command.Item
                    {...rowTooltipProps}
                    value="codebase {codebase.name} {codebase.id}"
                    disabled={step.kind === "none"}
                    onSelect={() => chooseCodebaseOption(codebase)}
                    data-menu-current={codebase.isCurrent ? "" : undefined}
                    class="menu-item-stagger"
                  >
                    <span class="inline-flex size-[13px] shrink-0"><CodebaseBadge mark={codebase.mark} /></span>
                    <span class="min-w-0 flex-1 truncate">{codebase.name}</span>
                    {#if codebase.note}
                      <span class="max-w-36 shrink-0 truncate text-xs text-(--solus-text-tertiary)">{codebase.note}</span>
                    {/if}
                    {#if codebase.isCurrent}
                      <CheckIcon size={14} class="shrink-0 text-(--solus-accent)" />
                    {/if}
                  </Command.Item>
                {/snippet}
              </TooltipUI.Trigger>
              <CodebaseTooltip details={codebaseTooltip(codebase)} />
            </TooltipUI.Root>
          {:else if row.kind === "not-here"}
            <Command.Item value="project {row.name} {row.projectId}" onSelect={() => openProjectPage(row.projectId)} class="menu-item-stagger">
              <span class="inline-flex size-[13px] shrink-0"><CodebaseBadge mark={row.mark} /></span>
              <span class="min-w-0 flex-1 truncate">{row.name}</span>
              <span class="max-w-36 shrink-0 truncate text-xs text-(--solus-text-tertiary)">Not set up here</span>
              <StepIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
            </Command.Item>
          {:else}
            {@const project = row.option}
            {@const isCurrent = marksProjectRow(chip, project.key, currentKey)}
            <Command.Item
              value="{project.label} {project.key}"
              onSelect={() => activate(project.checkout)}
              data-menu-current={isCurrent ? "" : undefined}
              class="group/project-row menu-item-stagger"
            >
              <ProjectFavicon projectKey={project.key} class="size-[13px]" />
              <span class="min-w-0 flex-1 {onAllProjects ? 'whitespace-normal break-words' : 'truncate'}">
                {project.label}
              </span>
              {#if project.hostLabel}
                <span class="{onAllProjects ? 'max-w-40 whitespace-normal break-words' : 'max-w-24 truncate'} shrink-0 text-xs text-(--solus-text-tertiary)">{project.hostLabel}</span>
              {/if}
              {#if onAllProjects}
                {#if isCurrent}<CheckIcon size={14} class="shrink-0 text-(--solus-accent)" />{/if}
              {:else}
              <ProjectRowAction
                selected={isCurrent}
                label={project.label}
                onRemove={() => removeProject(project)}
              />
              {/if}
            </Command.Item>
          {/if}
          {/each}
          {#if showsNoCodebase}
            <Command.Item value="no project" onSelect={clearCodebase} class="menu-item-stagger">
              <CodebaseIcon size={13} class="shrink-0 text-(--solus-text-tertiary) opacity-50" />
              <span class="min-w-0 flex-1 truncate">No project</span>
            </Command.Item>
          {/if}
        </Command.Group>
        {/if}


        {#if !onAllProjects}
        <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>

        {#if matchesSearch("new project create", query)}
        <Command.Item value="new project create" onSelect={openNewProjectFlow}>
          <PlusIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
          <span class="min-w-0 flex-1 truncate">New project…</span>
        </Command.Item>
        {/if}
        {#if matchesSearch("open project folder clone", query)}
        <Command.Item value="open project folder clone" onSelect={browse}>
          <FolderOpenIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
          <span class="min-w-0 flex-1 truncate">Open project…</span>
        </Command.Item>
        {/if}
        {#if !inChat && matchesSearch("switch to chat no project", query)}
          <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>
          <Command.Item value="switch to chat no project" onSelect={switchToChat}>
            <ChatIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
            <span class="min-w-0 flex-1 truncate">Switch to chat</span>
          </Command.Item>
        {/if}
        {/if}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>

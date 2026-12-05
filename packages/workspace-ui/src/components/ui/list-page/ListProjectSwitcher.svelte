<script lang="ts">
  import {
    ChevronDown as CaretDownIcon,
    Search as MagnifyingGlassIcon,
    FolderPlus as FolderPlusIcon,
    Layers as LayersIcon,
  } from "@lucide/svelte";
  import ProjectRowAction from "../ProjectRowAction.svelte";
  import { menuRowVariants } from "../menu/menu-row";
  import { cn } from "../../../lib/tw";
  import ProjectFavicon from "../ProjectFavicon.svelte";
  import { CHATS_GROUP_KEY } from "../../../contexts/projects/projects.store.svelte";
  import { abbreviateHome } from "../../../lib/paths";
  import { openAddProjectPicker } from "./add-project";
  import type { ListProjectOption } from "./list-page";

  interface Props {
    projects: ListProjectOption[];
    activeKey?: string;
    emptyLabel?: string;
    onSelect?: (option: ListProjectOption) => void;
    onSelectAll?: () => void;
    onSelectChats?: () => void;
    footerNote?: string;
    menuOpen?: boolean;
  }
  let {
    projects,
    activeKey,
    emptyLabel = "No project",
    onSelect,
    onSelectAll,
    onSelectChats,
    footerNote = "Switching clears search and filters",
    menuOpen = $bindable(false),
  }: Props = $props();

  let query = $state("");
  let queryEl = $state<HTMLInputElement | null>(null);

  const active = $derived(projects.find((p) => p.key === activeKey));
  const allActive = $derived(!!onSelectAll && !activeKey);
  const chatsActive = $derived(!!onSelectChats && activeKey === CHATS_GROUP_KEY);
  const showFilter = $derived(projects.length > 6);
  const matches = $derived(
    projects.filter(
      (project) =>
        !query.trim() ||
        project.label.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );

  function toggle() {
    menuOpen = !menuOpen;
    query = "";
    if (menuOpen) void Promise.resolve().then(() => queryEl?.focus());
  }

  $effect(() => {
    if (!menuOpen) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      menuOpen = false;
    };
    document.addEventListener("keydown", onKeydown, true);
    return () => document.removeEventListener("keydown", onKeydown, true);
  });

  function pick(option: ListProjectOption) {
    if (!option.available) return;
    menuOpen = false;
    query = "";
    if (onSelect) onSelect(option);
  }

  function pickAll() {
    menuOpen = false;
    query = "";
    onSelectAll?.();
  }

  function pickChats() {
    menuOpen = false;
    query = "";
    onSelectChats?.();
  }

  function addProject() {
    menuOpen = false;
    query = "";
    openAddProjectPicker(onSelect);
  }
</script>

<div
  class="relative -ml-2.5 min-w-0 shrink text-workspace-chrome @max-[30rem]/pane:ml-0 @max-[30rem]/pane:max-w-[9.5rem] @max-[30rem]/pane:shrink-0"
>
  {#if menuOpen}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="fixed inset-0 z-30" onclick={() => (menuOpen = false)}></div>
  {/if}

  <button
    type="button"
    class="relative z-40 flex h-[31px] max-w-full cursor-pointer items-center gap-2 overflow-hidden rounded-[9px] border-0 px-2.5 transition-colors duration-150 hover:bg-[var(--wash-2)] pointer-coarse:h-9 @max-[30rem]/pane:h-8! @max-[30rem]/pane:gap-1.5 @max-[30rem]/pane:rounded-full @max-[30rem]/pane:px-3 @max-[30rem]/pane:shadow-[shadow:var(--elev-ring)] {menuOpen ? 'bg-[var(--wash-2)]' : 'bg-transparent'}"
    title="Switch project"
    aria-label="Switch project"
    aria-haspopup="menu"
    aria-expanded={menuOpen}
    data-testid="project-switcher"
    onclick={toggle}
  >
    {#if active}
      {#key active.projectKey}
        <ProjectFavicon projectKey={active.key} class="size-4 shrink-0" />
      {/key}
    {:else if chatsActive}
      <ProjectFavicon projectKey={CHATS_GROUP_KEY} class="size-4 shrink-0" />
    {/if}
    <span
      class="truncate text-menu font-normal text-(--solus-text-secondary)"
    >
      {active?.label ?? (chatsActive ? "Chats" : allActive ? "All projects" : emptyLabel)}
    </span>
    <CaretDownIcon
      size={12}
      class="shrink-0 text-muted-foreground opacity-50 transition-transform duration-200 {menuOpen ? 'rotate-180' : ''}"
    />
  </button>

  {#if menuOpen}
    <div
      class="menu-surface absolute top-full left-0 z-40 mt-[5px] w-[min(19.25rem,calc(100vw-2rem))] p-[5px] text-workspace-chrome"
      role="menu"
      tabindex="-1"
    >
      {#if showFilter}
        <div
          class="mx-px mt-px mb-[3px] flex h-[30px] items-center gap-2 rounded-lg bg-[var(--wash-1)] px-[9px]"
        >
          <MagnifyingGlassIcon
            size={14}
            class="shrink-0 text-muted-foreground opacity-70"
          />
          <input
            bind:this={queryEl}
            bind:value={query}
            class="w-full border-0 bg-transparent outline-none"
            placeholder="Find a project…"
          />
        </div>
      {/if}

      {#if onSelectAll}
        <div class="group/project-row relative rounded-lg hover:bg-(--solus-surface-hover)">
          <button
            type="button"
            class={cn(
              menuRowVariants({ stagger: false }),
              "w-full text-left text-workspace-chrome",
            )}
            data-menu-current={allActive ? "" : undefined}
            onclick={pickAll}
          >
            <LayersIcon size={14} class="text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate {allActive ? 'font-medium' : ''}">
              All projects
            </span>
            <ProjectRowAction selected={allActive} label="All projects" />
          </button>
        </div>
      {/if}

      {#if onSelectChats}
        <div class="group/project-row relative rounded-lg hover:bg-(--solus-surface-hover)">
          <button
            type="button"
            class={cn(
              menuRowVariants({ stagger: false }),
              "w-full text-left text-workspace-chrome",
            )}
            data-menu-current={chatsActive ? "" : undefined}
            data-testid="project-switcher-chats"
            onclick={pickChats}
          >
            <ProjectFavicon projectKey={CHATS_GROUP_KEY} class="size-3.5" />
            <span class="min-w-0 flex-1 truncate {chatsActive ? 'font-medium' : ''}">
              Chats
            </span>
            <ProjectRowAction selected={chatsActive} label="Chats" />
          </button>
        </div>
      {/if}

      <div
        class="px-[9px] pt-[5px] pb-1 text-xs font-normal text-muted-foreground uppercase"
      >
        Projects
      </div>

      {#each matches as project (project.key)}
        {@const isActive = project.key === activeKey}
        <div class="group/project-row relative rounded-lg hover:bg-(--solus-surface-hover)">
          <button
            type="button"
            class={cn(
              menuRowVariants({ stagger: false }),
              "w-full text-left text-workspace-chrome",
              !project.available && "cursor-not-allowed opacity-50",
            )}
            data-menu-current={isActive ? "" : undefined}
            title={project.available
              ? abbreviateHome(project.projectKey)
              : `${abbreviateHome(project.projectKey)} — ${project.unavailableNote ?? "host unavailable"}`}
            disabled={!project.available}
            onclick={() => pick(project)}
          >
            <ProjectFavicon projectKey={project.key} class="size-3.5" />
            <span
              class="min-w-0 flex-1 truncate {isActive
 ? 'font-medium'
 : ''}"
            >
              {project.label}
            </span>
            <ProjectRowAction selected={isActive} label={project.label} />
          </button>
        </div>
      {/each}

      {#if matches.length === 0}
        <div class="px-[9px] pt-3 pb-3.5 text-muted-foreground">
          No project matches.
        </div>
      {/if}

      <button
        type="button"
        class="mt-0.5 flex h-[34px] w-full cursor-pointer items-center gap-[9px] rounded-lg border-0 bg-transparent px-[9px] text-left transition-colors duration-150 hover:bg-[var(--wash-2)]"
        data-testid="project-switcher-add"
        onclick={addProject}
      >
        <FolderPlusIcon size={14} class="shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate">Open project…</span>
      </button>

      <div
        class="mt-0.5 flex items-center border-t border-[var(--hairline)] px-[9px] pt-[7px] pb-1 text-xs text-muted-foreground"
      >
        {footerNote}
      </div>
    </div>
  {/if}
</div>

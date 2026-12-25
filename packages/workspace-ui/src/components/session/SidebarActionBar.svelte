<script lang="ts">
  import type { Snippet } from "svelte";
  import { Folder as FolderIcon, ServerOff as ServerOffIcon } from "@lucide/svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ListProjectRows from "../ui/list-page/ListProjectRows.svelte";
  import type { ProjectFilterChoice } from "./lib/sidebar-rows";
  import type { ServerItem } from "../../contexts/connections/servers.store.svelte";
  import SidebarHostFilter from "./SidebarHostFilter.svelte";
  import SidebarHostIcon from "./SidebarHostIcon.svelte";
  import { hostFilterLabel, type HostFilterChange } from "./lib/host-filter";

  interface Props {
    scopedProject?: ProjectFilterChoice | null;
    projectChoices?: ProjectFilterChoice[];
    onFilter?: (projectKey: string | null) => void;
    onAddProject?: () => void;
    hostChoices?: readonly ServerItem[];
    showsHost?: (serverId: string) => boolean;
    onHostFilter?: (change: HostFilterChange) => void;
    leading?: Snippet;
    trailing?: Snippet;
  }
  let {
    scopedProject = null,
    projectChoices = [],
    onFilter,
    onAddProject,
    hostChoices = [],
    showsHost = () => true,
    onHostFilter,
    leading,
    trailing,
  }: Props = $props();

  let menuOpen = $state(false);
  let menuEl: HTMLElement | null = $state(null);

  const shownHosts = $derived(hostChoices.filter((host) => showsHost(host.id)));
  const hasHostFilter = $derived(shownHosts.length < hostChoices.length);
  const showsHostFilter = $derived(!!onHostFilter && (hostChoices.length > 1 || hasHostFilter));
  const hostLabel = $derived(hostFilterLabel(shownHosts.map((host) => host.label), hostChoices.length));
  const filterLabel = $derived.by(() => {
    const project = scopedProject ? `Project: ${scopedProject.label}` : "";
    const host = hasHostFilter ? `Hosts: ${hostLabel}` : "";
    return [project, host].filter(Boolean).join(" · ");
  });
</script>

<div
  class="flex h-8 flex-shrink-0 items-center gap-1 px-3.5"
>
  {#if leading}
    <span class="min-w-0 flex-1">{@render leading()}</span>
  {/if}
  {#if onFilter || trailing}
    <span class="ml-auto flex shrink-0 items-center gap-0.5 pointer-coarse:gap-2">
      {#if onFilter}
        <DropdownMenu.Root bind:open={menuOpen}>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <button
                {...props}
                type="button"
                class="relative flex h-6 min-w-6 cursor-pointer items-center justify-center gap-0.5 rounded-lg {hasHostFilter ? 'px-1' : ''} transition-[background-color,box-shadow,color,scale] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:scale-[0.96] pointer-coarse:tap-area pointer-coarse:before:absolute pointer-coarse:before:left-1/2 pointer-coarse:before:top-1/2 pointer-coarse:before:size-10 pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:content-[''] {menuOpen
                  ? 'bg-[color-mix(in_oklch,var(--foreground)_7%,transparent)] text-foreground'
                  : scopedProject || hasHostFilter
                    ? 'text-primary'
                    : 'text-muted-foreground'}"
                aria-label={filterLabel
                  ? `Filter sessions by project. Current filter: ${filterLabel}`
                  : "Filter sessions by project"}
                title={filterLabel || "Filter by project"}
              >
                {#if scopedProject}
                  <ProjectFavicon projectKey={scopedProject.key} class="size-4" />
                {:else}
                  <FolderIcon class="size-4" />
                {/if}
                {#if hasHostFilter}
                  {#if shownHosts.length === 0}
                    <ServerOffIcon class="size-3.5" aria-hidden="true" />
                  {/if}
                  {#each shownHosts.slice(0, 2) as host (host.id)}
                    <SidebarHostIcon {host} class="size-3.5" />
                  {/each}
                  {#if shownHosts.length > 2}
                    <span class="text-xs leading-none font-medium" aria-hidden="true">+</span>
                  {/if}
                {/if}
              </button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            bind:ref={menuEl}
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            aria-label="Filter sessions by project"
            class="flex max-h-[min(32rem,calc(var(--bits-dropdown-menu-content-available-height,36rem)-1rem))] w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-2"
            onOpenAutoFocus={(event) => {
              const find = menuEl?.querySelector<HTMLInputElement>("[data-project-find]");
              if (!find) return;
              event.preventDefault();
              find.focus();
            }}
          >
            <ListProjectRows
              projects={projectChoices}
              activeKey={scopedProject?.key ?? ""}
              onSelectAll={() => onFilter(null)}
              onSelect={(option) => onFilter(option.key)}
              onSearchSelect={(option) => {
                menuOpen = false;
                onFilter(option.key);
              }}
              projectsFirst
              busyFirst
              showAdd={!!onAddProject}
              {onAddProject}
            />
            {#if showsHostFilter && onHostFilter}
              <SidebarHostFilter hosts={hostChoices} {showsHost} onChange={onHostFilter} />
            {/if}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
      {#if trailing}
        {@render trailing()}
      {/if}
    </span>
  {/if}
</div>

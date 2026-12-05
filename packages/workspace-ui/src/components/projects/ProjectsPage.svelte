<script lang="ts">
  import { tick } from "svelte";
  import { fly } from "svelte/transition";
  import { accountStore, getSettingsContext, getWorkspaceContext, serversStore } from "../../contexts";
  import { canDeleteProject, itemsInScope, projectListStore, searchProjects, type ProjectItem, type ProjectScope } from "../../contexts/project-list";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import { ListEmpty, ListFilterBar, ListPage, ListSkeleton, ListSortMenu, type ListFilterSpec } from "../ui/list-page";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
  import NewProjectDialog from "./NewProjectDialog.svelte";
  import ProjectContextMenu from "./ProjectContextMenu.svelte";
  import ProjectList from "./ProjectList.svelte";
  import ProjectPage from "./ProjectPage.svelte";
  import ProjectScopeStrip from "./ProjectScopeStrip.svelte";
  import { onlyNotSetUp, PROJECT_SORT_OPTIONS, projectGroups, rowKeysInOrder, type ProjectSort } from "./lib/project-rows";
  import { projectsPageRequest } from "./lib/projects-page-request.svelte";

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let scope = $state<ProjectScope>("yours");
  let query = $state("");
  let sort = $state<ProjectSort>("name");
  let isNotSetUpOnly = $state(false);
  let isCreating = $state(false);
  let rowMenu = $state<{ item: ProjectItem; x: number; y: number } | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let pageWidth = $state(0);
  let contentHeight = $state(0);
  let savedPanelWidth = $state(readSavedDetailPanelWidth("projects"));

  const projectId = $derived(session.router.params("projects")?.projectId ?? null);
  const item = $derived(projectListStore.itemOf(projectId));
  const selectedId = $derived(item?.id ?? projectId);
  const isPanelOpen = $derived(projectId !== null);
  const roomForSplit = $derived(canSplitDetailPanel(pageWidth));
  const splitList = $derived(isPanelOpen && roomForSplit);
  const panelWidth = $derived(detailPanelWidth("projects", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));

  const shownScope = $derived<ProjectScope>(accountStore.isSignedIn ? scope : "yours");
  const scoped = $derived({
    yours: itemsInScope(projectListStore.items, "yours", settings.pinnedProjectIds, projectListStore.teams),
    team: itemsInScope(projectListStore.items, "team", settings.pinnedProjectIds, projectListStore.teams),
    all: projectListStore.items,
  });
  const scopes = $derived([
    { id: "yours" as const, label: "Your projects", count: scoped.yours.length },
    { id: "team" as const, label: "Your teams", count: scoped.team.length },
    { id: "all" as const, label: `All of ${projectListStore.organizationName}`, count: scoped.all.length },
  ]);
  const rowContext = $derived({
    installationIdHere: projectListStore.installationIdHere,
    hostNameHere: projectListStore.hostNameHere,
    hostNameOf: (installationId: string) => projectListStore.hostNameOf(installationId),
    organizationName: projectListStore.organizationName,
    teamName: (teamId: string | null) => projectListStore.teamName(teamId),
    now: Date.now(),
  });
  const allGroups = $derived(projectGroups(searchProjects(scoped[shownScope], query), rowContext, sort));
  const groups = $derived(isNotSetUpOnly ? onlyNotSetUp(allGroups) : allGroups);
  const orderedIds = $derived(rowKeysInOrder(groups));
  const notSetUpCount = $derived(allGroups.reduce((count, group) => count + group.rows.filter((row) => !row.isSetUpHere).length, 0));
  const filters: ListFilterSpec[] = $derived([
    { key: "not-set-up", label: `Not set up on ${projectListStore.hostNameHere}`, count: notSetUpCount, active: isNotSetUpOnly, toggle: () => (isNotSetUpOnly = !isNotSetUpOnly) },
  ]);
  const note = $derived(
    accountStore.isSignedIn && !serversStore.activeOrganizationId && shownScope !== "yours" ? "Choose an organization in the switcher to see its projects." : null,
  );
  const isLoading = $derived(projectListStore.isLoading && projectListStore.items.length === 0);

  $effect(() => projectListStore.watch());

  $effect(() => {
    if (projectsPageRequest.isNewAsked && projectsPageRequest.takeNew()) isCreating = true;
  });

  $effect(() => {
    if (searchEl && !projectId) searchEl.focus();
  });

  function open(nextId: string | null) {
    session.router.navigate({ name: "projects", params: { projectId: nextId ?? undefined } }, { replace: true });
  }

  async function closePanel() {
    open(null);
    await tick();
    searchEl?.focus();
  }

  function close() {
    session.router.close("projects");
    requestInputFocus();
  }

  function step(offset: number) {
    const index = orderedIds.indexOf(selectedId ?? "");
    const nextId = orderedIds[Math.min(Math.max(index + offset, 0), orderedIds.length - 1)];
    if (nextId) open(nextId);
  }

  function onListKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && event.target === searchEl && orderedIds[0]) {
      event.preventDefault();
      open(selectedId && orderedIds.includes(selectedId) ? selectedId : orderedIds[0]);
    } else if (event.key === "Escape" && isPanelOpen) {
      event.preventDefault();
      void closePanel();
    }
  }

  function openRowMenu(event: MouseEvent, rowId: string) {
    const rowItem = projectListStore.itemOf(rowId);
    if (!rowItem) return;
    event.preventDefault();
    rowMenu = { item: rowItem, x: event.clientX, y: event.clientY };
  }

  function rowMenuActions(target: ProjectItem) {
    return {
      onOpen: () => open(target.id),
      onDelete: canDeleteProject(target) ? () => deleteProject(target) : null,
    };
  }

  function deleteRow(rowId: string) {
    const target = projectListStore.itemOf(rowId);
    if (target && canDeleteProject(target)) deleteProject(target);
  }

  function deleteProject(target: ProjectItem) {
    projectListStore.deleteWithUndo(settings, target);
    if (target.id === selectedId) void closePanel();
    else searchEl?.focus();
  }

  function created(createdId: string) {
    isCreating = false;
    open(createdId);
  }
</script>

{#snippet scopeStrip()}
  <ProjectScopeStrip {scopes} {scope} onSelect={(next) => (scope = next)} />
{/snippet}

{#snippet filterBar()}
  <ListFilterBar
    bind:query
    bind:searchEl
    compactText
    placeholder={splitList ? "Search projects…" : "Search projects, folders, teams…"}
    {filters}
    onClearFilters={() => (isNotSetUpOnly = false)}
  >
    {#snippet trailing()}
      {#if !splitList}
        <ListSortMenu bind:value={sort} options={PROJECT_SORT_OPTIONS} ariaLabel="Sort projects" />
      {/if}
    {/snippet}
  </ListFilterBar>
{/snippet}

<div
  class="@container relative flex min-h-0 flex-1 overflow-hidden bg-(--solus-container-bg)"
  bind:clientWidth={pageWidth}
  role="region"
  aria-label="Projects"
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="flex min-h-0 min-w-0 shrink-0 {splitList ? '' : 'w-full'}"
    style={splitList ? `width: ${pageWidth - panelWidth}px` : undefined}
    onkeydown={onListKeydown}
  >
    <ListPage
      page="projects"
      onRefresh={() => void projectListStore.load(true)}
      refreshing={projectListStore.isLoading}
      syncedAt={projectListStore.readAt}
      primaryAction={{ label: "New project", run: () => (isCreating = true) }}
      onClose={close}
      toolbarFilters
      scopes={accountStore.isSignedIn ? scopeStrip : undefined}
      filters={filterBar}
      contentOwnsScroll
      bind:contentHeight
    >
      {#if isLoading}
        <ListSkeleton />
      {:else if projectListStore.error && projectListStore.items.length === 0}
        <ListEmpty title="Solus could not read the projects.">
          {projectListStore.error}
          {#snippet actions()}
            <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => void projectListStore.load(true)}>Try again</button>
          {/snippet}
        </ListEmpty>
      {:else if groups.length === 0}
        <ListEmpty
          title={query.trim() || isNotSetUpOnly ? "Nothing matches" : shownScope === "yours" ? "Your picker has no projects" : "No projects here"}
        >
          {#if query.trim() || isNotSetUpOnly}
            Clear the search or the filter, or look in a different list.
          {:else if note}
            {note}
          {:else if shownScope === "yours"}
            Open a folder from the project picker, or make a new project. A shared project joins this list when you add it to your picker.
          {:else if shownScope === "team"}
            Your teams have no projects yet.
          {:else}
            Make a project with New project.
          {/if}
        </ListEmpty>
      {:else}
        <ProjectList {groups} height={contentHeight} {selectedId} onOpen={(nextId) => open(nextId)} onContextMenu={openRowMenu} onDelete={deleteRow} />
      {/if}
    </ListPage>
  </div>

  {#if isPanelOpen}
    <div
      tabindex="-1"
      role="presentation"
      class="flex flex-col bg-background {splitList
        ? 'absolute inset-y-0 right-0 z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'
        : 'absolute inset-0 z-50'}"
      style={splitList ? `width: ${panelWidth}px` : undefined}
      transition:fly={{ x: 14, duration: reduceMotion ? 0 : 200 }}
    >
      {#if splitList}
        <DetailPanelResizeHandle
          width={panelWidth}
          maxWidth={maxPanelWidth}
          label="Resize project panel"
          onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
          onCommit={(width) => saveDetailPanelWidth("projects", clampDetailPanelWidth(width, pageWidth))}
        />
      {/if}
      {#if item}
        {#key item.id}
          <ProjectPage
            {item}
            onPrevious={orderedIds.length > 1 ? () => step(-1) : null}
            onNext={orderedIds.length > 1 ? () => step(1) : null}
            onClose={() => void closePanel()}
            onOpen={(nextId) => open(nextId)}
            onDeleted={() => void closePanel()}
          />
        {/key}
      {:else}
        <div class="flex flex-1 items-start justify-center px-6 pt-16">
          <p class="m-0 max-w-sm text-center text-workspace-chrome text-muted-foreground">
            {isLoading ? "Reading the projects…" : "This project is not in your list. It was deleted, or nobody shared it with you."}
          </p>
        </div>
      {/if}
    </div>
  {/if}
</div>

{#if isCreating}
  <NewProjectDialog onClose={() => { isCreating = false; searchEl?.focus(); }} onCreated={created} />
{/if}

{#if rowMenu}
  {@const actions = rowMenuActions(rowMenu.item)}
  <ProjectContextMenu
    x={rowMenu.x}
    y={rowMenu.y}
    onOpen={actions.onOpen}
    onDelete={actions.onDelete}
    onClose={() => (rowMenu = null)}
  />
{/if}

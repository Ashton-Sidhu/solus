<script lang="ts">
  import { tick, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import { accountStore, getSettingsContext, getWorkspaceContext, serversStore } from "../../contexts";
  import { canDeleteProject, itemsInScope, searchProjects, type ProjectItem, type ProjectScope } from "../../contexts/projects/project-items";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import { requestOpenProject } from "../servers/lib/open-project-flow";
  import { ListEmpty, ListFilterBar, ListPage, ListSkeleton, ListSortMenu, type ListFilterSpec } from "../ui/list-page";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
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
  let rowMenu = $state<{ item: ProjectItem; x: number; y: number } | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let pageWidth = $state(0);
  let contentHeight = $state(0);
  let savedPanelWidth = $state(readSavedDetailPanelWidth("projects"));
  let markedId = $state<string | null>(null);

  const projectId = $derived(session.router.params("projects")?.projectId ?? null);
  const item = $derived(projectsStore.itemOf(projectId));
  const openId = $derived(item?.id ?? projectId);
  const isProjectOpen = $derived(projectId !== null);
  const splitList = $derived(isProjectOpen && canSplitDetailPanel(pageWidth));
  const panelWidth = $derived(detailPanelWidth("projects", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));

  const shownScope = $derived<ProjectScope>(accountStore.isSignedIn ? scope : "yours");
  const scoped = $derived({
    yours: itemsInScope(projectsStore.items, "yours", settings.pinnedProjectIds, projectsStore.teams),
    team: itemsInScope(projectsStore.items, "team", settings.pinnedProjectIds, projectsStore.teams),
    all: projectsStore.items,
  });
  const scopes = $derived([
    { id: "yours" as const, label: "Your projects", count: scoped.yours.length },
    { id: "team" as const, label: "Your teams", count: scoped.team.length },
    { id: "all" as const, label: `All of ${projectsStore.organizationName}`, count: scoped.all.length },
  ]);
  const rowContext = $derived({
    hostIdHere: projectsStore.hostIdHere,
    hostNameHere: projectsStore.hostNameHere,
    hostNameOf: (hostId: string) => projectsStore.hostNameOf(hostId),
    organizationName: projectsStore.organizationName,
    teamName: (teamId: string | null) => projectsStore.teamName(teamId),
    now: Date.now(),
  });
  const allGroups = $derived(projectGroups(searchProjects(scoped[shownScope], query), rowContext, sort));
  const groups = $derived(isNotSetUpOnly ? onlyNotSetUp(allGroups) : allGroups);
  const orderedIds = $derived(rowKeysInOrder(groups));
  const notSetUpCount = $derived(allGroups.reduce((count, group) => count + group.rows.filter((row) => !row.isSetUpHere).length, 0));
  const filters: ListFilterSpec[] = $derived([
    { key: "not-set-up", label: `Not set up on ${projectsStore.hostNameHere}`, count: notSetUpCount, active: isNotSetUpOnly, toggle: () => (isNotSetUpOnly = !isNotSetUpOnly) },
  ]);
  const note = $derived(
    accountStore.isSignedIn && !serversStore.activeOrganizationId && shownScope !== "yours" ? "Choose an organization in the switcher to see its projects." : null,
  );
  const isLoading = $derived(projectsStore.isLoading && projectsStore.items.length === 0);

  $effect(() => projectsStore.watch());

  $effect(() => {
    if (projectsPageRequest.isNewAsked && projectsPageRequest.takeNew()) newProject();
  });

  $effect(() => {
    if (searchEl && !projectId) searchEl.focus();
  });

  function open(nextId: string | null) {
    if (nextId) markedId = nextId;
    session.router.navigate({ name: "projects", params: { projectId: nextId ?? undefined } }, { replace: true });
  }

  async function closeProject() {
    open(null);
    await tick();
    searchEl?.focus();
  }

  function close() {
    session.router.close("projects");
    requestInputFocus();
  }

  function idBeside(id: string | null, offset: number): string | undefined {
    const index = orderedIds.indexOf(id ?? "");
    return orderedIds[Math.min(Math.max(index + offset, 0), orderedIds.length - 1)];
  }

  function step(offset: number) {
    const nextId = idBeside(openId, offset);
    if (nextId) open(nextId);
  }

  function onListKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      if (isProjectOpen) step(offset);
      else markedId = idBeside(markedId, offset) ?? null;
    } else if (event.key === "Enter" && event.target === searchEl && orderedIds[0]) {
      event.preventDefault();
      open(markedId && orderedIds.includes(markedId) ? markedId : orderedIds[0]);
    } else if (event.key === "Escape" && isProjectOpen) {
      event.preventDefault();
      void closeProject();
    }
  }

  function onProjectKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    void closeProject();
  }

  function openRowMenu(event: MouseEvent, rowId: string) {
    const rowItem = projectsStore.itemOf(rowId);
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
    const target = projectsStore.itemOf(rowId);
    if (target && canDeleteProject(target)) deleteProject(target);
  }

  function deleteProject(target: ProjectItem) {
    projectsStore.deleteWithUndo(settings, target);
    if (target.id === openId) void closeProject();
    else searchEl?.focus();
  }

  function newProject() {
    requestOpenProject({
      source: "new",
      serverId: projectsStore.serverIdHere ?? undefined,
      onProjectCreated: (created) => {
        open(created.projectId);
        searchEl?.focus();
      },
      onDismissed: () => searchEl?.focus(),
    });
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
    inert={isProjectOpen && !splitList}
    onkeydown={onListKeydown}
  >
    <ListPage
      page="projects"
      onRefresh={() => void projectsStore.load(true)}
      refreshing={projectsStore.isLoading}
      syncedAt={projectsStore.readAt}
      primaryAction={{ label: "New project", run: newProject }}
      onClose={close}
      toolbarFilters
      scopes={accountStore.isSignedIn ? scopeStrip : undefined}
      filters={filterBar}
      contentOwnsScroll
      bind:contentHeight
    >
      {#if isLoading}
        <ListSkeleton />
      {:else if projectsStore.error && projectsStore.items.length === 0}
        <ListEmpty title="Solus could not read the projects.">
          {projectsStore.error}
          {#snippet actions()}
            <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => void projectsStore.load(true)}>Try again</button>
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
        <ProjectList {groups} height={contentHeight} selectedId={openId ?? markedId} onOpen={(nextId) => open(nextId)} onContextMenu={openRowMenu} onDelete={deleteRow} />
      {/if}
    </ListPage>
  </div>

  {#if isProjectOpen}
    <div
      {@attach (page) => untrack(() => { if (!splitList) page.focus(); })}
      tabindex="-1"
      role="presentation"
      class="absolute flex flex-col bg-background outline-none {splitList
        ? 'inset-y-0 right-0 z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'
        : 'inset-0 z-50'}"
      style={splitList ? `width: ${panelWidth}px` : undefined}
      onkeydown={onProjectKeydown}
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
        {#key projectId}
          <ProjectPage
            {item}
            onPrevious={orderedIds.length > 1 ? () => step(-1) : null}
            onNext={orderedIds.length > 1 ? () => step(1) : null}
            onClose={() => void closeProject()}
            onOpen={(nextId) => open(nextId)}
            onDeleted={() => void closeProject()}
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

<script lang="ts">
  import { NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
  import { tick, untrack } from "svelte";
  import { Star as StarIcon } from "@lucide/svelte";
  import type { Automation } from "@solus/contracts/types";
  import type { ResourceVerb } from "@solus/contracts/permissions";
  import {
    getWorkspaceContext,
    getClientShellContext,
    hosts,
    runtime,
    serversStore,
    projectsStore,
    normalizeProjectRoot,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import {
    ListEmpty,
    ListFilterBar,
    ListFilterGroup,
    ListProjectFilter,
    ListSortMenu,
    ListGroup,
    ListPage,
    ListSkeleton,
    syncStamp,
    type ListFilterSpec,
    type ListProjectOption,
  } from "../ui/list-page";
  import { folderLabel } from "./lib/automation-format";
  import { automationListMachineIds } from "./lib/automation-machines";
  import AutomationBuilder from "./AutomationBuilder.svelte";
  import AutomationContextMenu from "./AutomationContextMenu.svelte";
  import AutomationLaunchpad from "./AutomationLaunchpad.svelte";
  import AutomationRow from "./AutomationRow.svelte";
  import {
    automationProjectKey,
    automationProjectOptions,
    automationsInScope,
  } from "./lib/automation-projects";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import type { InlinePageProps } from "../ui/lib/pane-surface";
  import { comboHint } from "../../lib/keybindings/manifest";

  let { paneId }: InlinePageProps = $props();

  const session = getWorkspaceContext();
  const pane = paneActions(() => paneId);
  const shell = getClientShellContext();
  const store = session.automationsStore;
  const scopeKey = $derived(
    session.projectPageScope.kind === "project"
      ? session.projectPageScope.key
      : null,
  );
  const machineIds = $derived(
    automationListMachineIds(serversStore.executionServers),
  );
  const machineKey = $derived(machineIds.join("\n"));
  const hostItems = $derived(store.itemsForHosts(machineIds));

  const open = $derived(session.router.at("automations"));
  const canShowBuilderPane = $derived(shell.hasCompanionPanes);

  type View =
    | { kind: "list" }
    | { kind: "edit"; automation: Automation | null };
  let view = $state<View>({ kind: "list" });

  const projectKeyByAutomationId = $derived(
    new Map(
      hostItems.map((automation) => [
        automation.id,
        automationProjectKey(
          automation.action.cwd,
          store.hostFor(automation.id),
          (serverId, path) => projectsStore.projectKeyFor(serverId, path),
        ),
      ]),
    ),
  );
  const projectKeyOf = (automation: Automation) =>
    projectKeyByAutomationId.get(automation.id) ?? automation.action.cwd;
  const projectOptions = $derived(
    automationProjectOptions(
      projectKeyByAutomationId.values(),
      [
        ...session.logicalProjects
          .filter((project) =>
            project.checkouts.some((checkout) =>
              machineIds.includes(checkout.serverId),
            ),
          )
          .map((project) => project.key),
        ...(scopeKey ? [scopeKey] : []),
      ],
      (projectKeys) => session.projectOptionsFor(projectKeys),
    ),
  );
  const projectLabelByKey = $derived(
    new Map(projectOptions.map((option) => [option.key, option.label])),
  );
  const launchpadProjectPath = $derived(
    scopeKey === NEW_CHAT_DIRECTORY
      ? NEW_CHAT_DIRECTORY
      : (session.projectPageScope.kind === "project"
          ? session.projectPageScope.checkout?.projectRoot
          : null) ?? session.galleryProjectPath,
  );

  type StatusFilter = "all" | "active" | "paused" | "archived";
  type SortMode = "recent" | "name";
  type StatusSectionId =
    | "running"
    | "failed"
    | "active"
    | "paused"
    | "archived";
  type StatusSection = {
    id: StatusSectionId;
    label: string;
    items: Automation[];
  };
  const SORT_OPTIONS: { value: SortMode; label: string }[] = [
    { value: "recent", label: "Recent" },
    { value: "name", label: "Name" },
  ];
  const STATUS_SECTION_ORDER: { id: StatusSectionId; label: string }[] = [
    { id: "running", label: "Running" },
    { id: "failed", label: "Needs attention" },
    { id: "active", label: "Active" },
    { id: "paused", label: "Paused" },
    { id: "archived", label: "Archived" },
  ];

  let query = $state("");
  let statusFilter = $state<StatusFilter>("all");
  let showStarred = $state(false);
  let sortMode = $state<SortMode>("recent");
  let searchEl = $state<HTMLInputElement | null>(null);
  let selectedId = $state<string | null>(null);
  let collapsedGroups = $state<Record<string, boolean>>({});
  let automationContextMenu = $state<{
    automation: Automation;
    x: number;
    y: number;
  } | null>(null);

  $effect(() => {
    if (open) store.showRunGraphs();
  });

  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    const interval = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(interval);
  });

  const scoped = $derived(
    automationsInScope(hostItems, session.projectPageScope, projectKeyOf),
  );

  const counts = $derived.by(() => {
    let active = 0;
    let paused = 0;
    let archived = 0;
    for (const automation of scoped) {
      if (automation.archivedAt) archived++;
      else if (automation.enabled) active++;
      else paused++;
    }
    return { all: scoped.length - archived, active, paused, archived };
  });

  const statusSegments = $derived([
    { value: "all", label: "All", count: counts.all },
    { value: "archived", label: "Archived", count: counts.archived },
    {
      value: "active",
      label: "Active",
      short: "On",
      count: counts.active,
    },
    {
      value: "paused",
      label: "Paused",
      short: "Off",
      count: counts.paused,
    },
  ] satisfies Array<{
    value: StatusFilter;
    label: string;
    short?: string;
    count: number;
  }>);

  const isInitialLoading = $derived(store.isInitialLoadingHosts(machineIds));
  const showEmpty = $derived(!isInitialLoading && hostItems.length === 0);
  const synced = syncStamp(() => store.loading);

  const automations = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return scoped
      .filter((a) => {
        if ((statusFilter === "archived") !== !!a.archivedAt) return false;
        if (statusFilter === "active" && !a.enabled) return false;
        if (statusFilter === "paused" && a.enabled) return false;
        if (showStarred && !a.favorite) return false;
        if (!q) return true;
        const projectLabel = projectLabelByKey.get(projectKeyOf(a));
        return (
          a.name.toLowerCase().includes(q) ||
          folderLabel(a.action.cwd).toLowerCase().includes(q) ||
          projectLabel?.toLowerCase().includes(q) === true
        );
      })
      .sort((a, b) => {
        if (!!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
        if (sortMode === "name") return a.name.localeCompare(b.name);
        return b.createdAt.localeCompare(a.createdAt);
      });
  });

  const automationSections: StatusSection[] = $derived.by(() => {
    const groups = new Map<StatusSectionId, Automation[]>();
    for (const a of automations) {
      const sectionId: StatusSectionId = a.archivedAt
        ? "archived"
        : a.lastRunStatus === "running"
          ? "running"
          : a.lastRunStatus === "failed"
            ? "failed"
            : a.enabled
              ? "active"
              : "paused";
      let group = groups.get(sectionId);
      if (!group) {
        group = [];
        groups.set(sectionId, group);
      }
      group.push(a);
    }
    return STATUS_SECTION_ORDER.filter((section) => groups.has(section.id)).map(
      (section) => ({
        ...section,
        items: groups.get(section.id)!,
      }),
    );
  });

  const listFilters = $derived<ListFilterSpec[]>([
    {
      key: "starred",
      label: "Starred",
      icon: StarIcon,
      count: scoped.filter((a) => a.favorite).length,
      active: showStarred,
      toggle: () => (showStarred = !showStarred),
    },
  ]);

  $effect(() => {
    if (open) {
      query = "";
      statusFilter = "all";
      showStarred = false;
      sortMode = "recent";
      selectedId = null;
      const focusId = session.router.params("automations")?.automationId;
      if (focusId) {
        const scopeServerIds = untrack(() => machineIds);
        void store.loadHosts(scopeServerIds).then(() => {
          const target = store
            .itemsForHosts(scopeServerIds)
            .find((automation) => automation.id === focusId);
          view = target
            ? { kind: "edit", automation: target }
            : { kind: "list" };
        });
      } else {
        view = { kind: "list" };
        if (!runtime.shouldSuppressFocus) {
          void tick().then(() => searchEl?.focus());
        }
      }
    }
  });

  $effect(() => {
    if (!open || !machineKey) return;
    void store.loadHosts(untrack(() => machineIds));
  });

  useScope("automations", { active: () => open });
  useKeybinding("automations.current-project", () => {
    session.scopePageToCurrentProject();
  }, { enabled: () => open });
  useKeybinding(
    "automations.close",
    () => {
      if (view.kind === "edit") backToList();
      else close();
    },
    { enabled: () => open },
  );
  useKeybinding("automations.clone", () => {
    const selected = automations.find((a) => a.id === selectedId);
    if (selected) void cloneAutomation(selected);
  }, { enabled: () => open && view.kind === "list" });
  useKeybinding("automations.new", () => startCreate(), {
    enabled: () => open && view.kind === "list",
  });

  function close() {
    session.router.close("automations");
    requestInputFocus();
  }

  function startCreate() {
    if (canShowBuilderPane) {
      session.openAutomationBuilder(null);
      return;
    }
    view = { kind: "edit", automation: null };
  }
  function startEdit(a: Automation) {
    if (canShowBuilderPane) {
      session.openAutomationBuilder(a.id);
      return;
    }
    view = { kind: "edit", automation: a };
  }
  function backToList() {
    view = { kind: "list" };
  }

  function openSeeded(a: Automation) {
    session.setProjectPageScope({ kind: "all" });
    query = "";
    statusFilter = "all";
    showStarred = false;
    startEdit(a);
  }

  function selectProject(option: ListProjectOption | null) {
    if (option && !option.available) return;
    if (option) session.scopePageToProject(option.key);
    else session.setProjectPageScope({ kind: "all" });
    selectedId = null;
    query = "";
  }

  let observedProjectKey = "";
  $effect(() => {
    if (!open) return;
    const nextKey = scopeKey ?? "all";
    if (!observedProjectKey) {
      observedProjectKey = nextKey;
      return;
    }
    if (observedProjectKey === nextKey) return;
    observedProjectKey = nextKey;
    selectedId = null;
    query = "";
    void tick().then(() => searchEl?.focus());
  });

  function removeProject(option: ListProjectOption) {
    void projectsStore.removeProject(option.key);
  }

  function clearFilters() {
    session.setProjectPageScope({ kind: "all" });
    query = "";
    statusFilter = "all";
    showStarred = false;
    searchEl?.focus();
  }

  function clearMenuFilters() {
    statusFilter = "all";
    showStarred = false;
    if (scopeKey) selectProject(null);
  }

  function may(a: Automation, verb: ResourceVerb): boolean {
    return hosts.get(store.hostFor(a.id))?.me.may(verb, { kind: "automation", id: a.id, role: a.role }) ?? true;
  }

  function mayClone(a: Automation): boolean {
    return hosts.get(store.hostFor(a.id))?.me.may("host.use") ?? true;
  }

  async function toggleEnabled(a: Automation, e?: Event) {
    e?.stopPropagation();
    if (!may(a, "edit")) return;
    await store.setEnabled(a.id, !a.enabled);
  }

  async function runNow(a: Automation, e?: Event) {
    e?.stopPropagation();
    if (!may(a, "drive")) return;
    await store.runNow(a.id);
  }

  async function cancelRun(a: Automation, e?: Event) {
    e?.stopPropagation();
    await store.cancel(a.id);
  }

  async function toggleFavorite(a: Automation, e?: Event) {
    e?.stopPropagation();
    if (!may(a, "edit")) return;
    await store.setFavorite(a.id, !a.favorite);
  }

  async function cloneAutomation(a: Automation, e?: Event) {
    e?.stopPropagation();
    if (!mayClone(a)) return;
    try {
      openSeeded(await store.clone(a.id));
    } catch (error) {
      toasts.error("Couldn't clone automation", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function deleteAutomation(a: Automation, e?: Event) {
    e?.stopPropagation();
    if (!may(a, "edit")) return;
    if (!store.softRemove(a.id)) return;
    toasts.undo("Automation deleted", () => store.restorePending(), {
      onDismiss: () => void store.commitPending(),
    });
  }

  function openAutomationContextMenu(
    event: MouseEvent,
    automation: Automation,
  ) {
    event.preventDefault();
    event.stopPropagation();
    selectedId = automation.id;
    automationContextMenu = {
      automation,
      x: event.clientX,
      y: event.clientY,
    };
  }

  function onListKeydown(e: KeyboardEvent) {
    const inField =
      e.target instanceof HTMLElement && e.target.closest("input, textarea");
    const selected = automations.find((a) => a.id === selectedId) ?? null;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (automations.length === 0) return;
      e.preventDefault();
      const index = selected ? automations.indexOf(selected) : -1;
      const next =
        e.key === "ArrowDown"
          ? Math.min(index + 1, automations.length - 1)
          : Math.max(index - 1, 0);
      selectedId = automations[next].id;
    } else if (e.key === "Enter" && selected && !inField) {
      e.preventDefault();
      startEdit(selected);
    } else if (e.key === " " && selected && !inField) {
      e.preventDefault();
      void toggleEnabled(selected);
    }
  }
</script>

{#snippet filterBar()}
  <ListFilterBar
    bind:query
    bind:searchEl
    compactText
    placeholder="Search automations…"
    filters={listFilters}
    activeCount={Number(statusFilter !== "all") + Number(!!scopeKey)}
    onClearFilters={clearMenuFilters}
  >
    {#snippet filterContent()}
      <ListProjectFilter
        projects={projectOptions}
        activeKey={scopeKey ?? ""}
        emptyLabel="All projects"
        onSelect={selectProject}
        onSelectAll={() => selectProject(null)}
        currentKey={session.currentProjectKey}
        onRemoveProject={removeProject}
        footerNote="Switching keeps filters, clears search"
      />
      <ListFilterGroup
        label="Status"
        options={statusSegments}
        selected={[statusFilter]}
        onChange={(next) => (statusFilter = next[0])}
      />
    {/snippet}
    {#snippet trailing()}
      <ListSortMenu
        bind:value={sortMode}
        options={SORT_OPTIONS}
        ariaLabel="Sort automations"
      />
    {/snippet}
  </ListFilterBar>
{/snippet}

{#if open}
  <div
    class="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-chrome-dense focus:outline-none"
    role="dialog"
    aria-label="Automations"
    tabindex="-1"
  >
    {#if view.kind === "edit"}
      <AutomationBuilder automation={view.automation} onDone={backToList} />
    {:else}
      <ListPage
        page="automations"
        onRefresh={() => void store.loadHosts(machineIds)}
        refreshing={store.loading}
        syncedAt={synced.at}
        primaryAction={showEmpty
          ? undefined
          : { label: "New automation", shortcut: comboHint("automations.new"), run: startCreate }}
        onClose={close}
        toolbarFilters
        filters={showEmpty && projectOptions.length === 0 ? undefined : filterBar}
      >
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div onkeydown={onListKeydown} role="presentation">
          {#if isInitialLoading}
            <ListSkeleton plan={[[52, 38, 44, 30]]} identWidth={110} />
          {:else if !showEmpty && automations.length === 0}
            <ListEmpty title="No automations match.">
              Try a different search or filter.
              {#snippet actions()}
                <button
                  type="button"
                  class={PAGE_SECONDARY_BTN}
                  onclick={clearFilters}
                >
                  Clear filters
                </button>
              {/snippet}
            </ListEmpty>
          {:else}
            {#each automationSections as section (section.id)}
              <ListGroup
                label={section.label}
                count={section.items.length}
                open={!collapsedGroups[section.id]}
                onToggle={() =>
                  (collapsedGroups = {
                    ...collapsedGroups,
                    [section.id]: !collapsedGroups[section.id],
                  })}
              >
                <ul
                  class="flex flex-col"
                  role="list"
                  aria-label={section.label}
                >
                  {#each section.items as a (a.id)}
                    <li>
                      <AutomationRow
                        automation={a}
                        projectLabel={projectLabelByKey.get(projectKeyOf(a)) ??
                          folderLabel(a.action.cwd)}
                        projectPath={normalizeProjectRoot(a.action.cwd)}
                        serverId={store.hostFor(a.id)}
                        canEdit={may(a, "edit")}
                        canRun={may(a, "drive")}
                        canClone={mayClone(a)}
                        recentRuns={store.recentRuns.get(a.id) ?? []}
                        {now}
                        selected={selectedId === a.id}
                        onOpen={startEdit}
                        onToggleEnabled={toggleEnabled}
                        onRunNow={runNow}
                        onCancelRun={cancelRun}
                        onToggleFavorite={toggleFavorite}
                        onClone={cloneAutomation}
                        onDelete={deleteAutomation}
                        onContextMenu={openAutomationContextMenu}
                      />
                    </li>
                  {/each}
                </ul>
              </ListGroup>
            {/each}
          {/if}

          {#if !isInitialLoading}
            <div
              class={showEmpty
                ? "pt-[22px]"
                : "pt-[30px]"}
            >
              <AutomationLaunchpad
                projectPath={launchpadProjectPath}
                onOpen={openSeeded}
                onCreateBlank={startCreate}
              />
            </div>
          {/if}
        </div>
      </ListPage>

      {#if automationContextMenu}
        {@const menuAutomation = automationContextMenu.automation}
        <AutomationContextMenu
          x={automationContextMenu.x}
          y={automationContextMenu.y}
          automation={menuAutomation}
          canEdit={may(menuAutomation, "edit")}
          canRun={may(menuAutomation, "drive")}
          canClone={mayClone(menuAutomation)}
          onEdit={() => startEdit(menuAutomation)}
          onRunNow={() => void runNow(menuAutomation)}
          onCancelRun={() => void cancelRun(menuAutomation)}
          onToggleEnabled={() => void toggleEnabled(menuAutomation)}
          onToggleFavorite={() => void toggleFavorite(menuAutomation)}
          onClone={() => void cloneAutomation(menuAutomation)}
          onDelete={() => deleteAutomation(menuAutomation)}
          onClose={() => (automationContextMenu = null)}
        />
      {/if}
    {/if}
  </div>
{/if}

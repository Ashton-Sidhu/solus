<script lang="ts">
  import { tick, untrack } from "svelte";
  import { Star, Trash2, ChevronLeft, ChevronRight, Pause, Play } from "@lucide/svelte";
  import {
    automationList, automationSorts, automationTriggers, updateAutomationSelection,
    type AutomationSort, type AutomationView,
  } from "@solus/client-core/automation-list";
  import type { Automation, AutomationTriggerType } from "@solus/contracts/types";
  import type { ResourceVerb } from "@solus/contracts/permissions";
  import {
    getWorkspaceContext,
    getClientShellContext,
    hosts,
    runtime,
    serversStore,
    foldersStore,
    notificationHubStore,
  } from "../../contexts";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { toasts } from "../../lib/toasts";
  import HostFilterGroup from "../servers/HostFilterGroup.svelte";
  import { allHostsOption, hostOptionForId } from "../servers/lib/host-options";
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
    ListBulkBar,
    ListBulkAction,
    ListSelection,
    ListPage,
    ListSkeleton,
    syncStamp,
    type ListProjectOption,
  } from "../ui/list-page";
  import { folderLabel } from "./lib/automation-format";
  import { automationListMachineIds } from "./lib/automation-machines";
  import AutomationBuilder from "./AutomationBuilder.svelte";
  import AutomationContextMenu from "./AutomationContextMenu.svelte";
  import AutomationLaunchpad from "./AutomationLaunchpad.svelte";
  import AutomationViews from "./AutomationViews.svelte";
  import AutomationRow from "./AutomationRow.svelte";
  import {
    automationProjectKey,
    automationProjectOptions,
    automationsInScope,
  } from "./lib/automation-projects";

  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const store = session.automationsStore;
  const scopeKey = $derived(
    session.projectPageScope.kind === "project"
      ? session.projectPageScope.key
      : null,
  );
  const machineIds = $derived(automationListMachineIds(serversStore.executionServers));
  const machineKey = $derived(machineIds.join("\n"));
  const hostItems = $derived(store.itemsForHosts(machineIds));

  const open = $derived(session.router.at("automations"));
  const canShowBuilderPane = $derived(shell.hasCompanionPanes);
  const focusedAutomationId = $derived(session.router.params("automations")?.automationId);
  const paneOpen = $derived(session.router.at("automation"));

  type View = { kind: "list" } | { kind: "edit"; automation: Automation | null };
  let view = $state<View>({ kind: "list" });

  const projectKeyByAutomationId = $derived(
    new Map(
      hostItems.map((automation) => [
        automation.id,
        automationProjectKey(
          automation.action.cwd,
          store.hostFor(automation.id),
          (serverId, path) => foldersStore.projectKeyFor(serverId, path),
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
  let query = $state("");
  let statusFilter = $state<AutomationView>("all");
  let sortMode = $state<AutomationSort>("last");
  let host = $state("");
  let trigger = $state<AutomationTriggerType | "">("");
  let searchEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLDivElement>();
  let expandedId = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  const selection = new ListSelection();
  let busy = $state(false);
  const pageSize = 50;
  let page = $state(0);
  let automationContextMenu = $state<{
    automation: Automation;
    x: number;
    y: number;
  } | null>(null);

  $effect(() => {
    if (open) untrack(() => store.showRunGraphs());
  });

  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    const interval = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(interval);
  });

  const scoped = $derived(automationsInScope(hostItems, session.projectPageScope, projectKeyOf));

  const isInitialLoading = $derived(store.isInitialLoadingHosts(machineIds));
  const error = $derived(machineIds.map(id => store.loadErrors.get(id)).find(Boolean));
  const showEmpty = $derived(!isInitialLoading && !error && hostItems.length === 0);
  const synced = syncStamp(() => store.loading);
  const machines = $derived(serversStore.executionServers
    .filter(server => machineIds.includes(server.id))
    .map(server => ({ value: server.id, label: server.label })));
  const items = $derived(scoped.map(automation => ({
    automation,
    project: projectLabelByKey.get(projectKeyOf(automation)) ?? folderLabel(automation.action.cwd),
    hostId: store.hostFor(automation.id) ?? "",
  })));
  const results = $derived(automationList(items, query, statusFilter, sortMode, trigger || undefined, host));
  const lastPage = $derived(Math.max(0, Math.ceil(results.rows.length / pageSize) - 1));
  const start = $derived(Math.min(page, lastPage) * pageSize);
  const visible = $derived(results.rows.slice(start, start + pageSize));
  const editable = $derived(visible.filter(row => may(row.automation, "edit")));
  const checked = $derived(editable.filter(row => selection.has(row.automation.id)));
  const allStarred = $derived(checked.every(row => row.automation.favorite));
  const pause = $derived(checked.some(row => row.automation.enabled));

  $effect.pre(() => {
    if (!open) return;
    void [query, scopeKey, host, trigger, statusFilter, sortMode];
    untrack(() => changePage(0));
  });

  $effect(() => {
    selection.setOrder(editable.map(row => row.automation.id));
    untrack(() => selection.retainVisible());
  });

  function toggleResult(a: Automation) {
    selectedId = a.id;
    expandedId = expandedId === a.id ? null : a.id;
    const serverId = store.hostFor(a.id);
    if (expandedId && serverId && a.lastRunId && a.lastRunStatus !== "running") {
      notificationHubStore.readAutomationRun(serverId, a.lastRunId);
    }
  }

  async function revealResult(target: Automation) {
    view = { kind: "list" };
    if (!scoped.some(a => a.id === target.id)) session.setProjectPageScope({ kind: "all" });
    if (target.archivedAt) statusFilter = "archived";
    await tick();
    const index = results.rows.findIndex(row => row.automation.id === target.id);
    if (index < 0 || !open || focusedAutomationId !== target.id) return;
    changePage(Math.floor(index / pageSize));
    toggleResult(target);
    await tick();
    listEl?.querySelector<HTMLElement>("[data-automation][aria-expanded=true]")?.scrollIntoView({ block: "nearest" });
  }

  function changePage(next: number) {
    page = next;
    expandedId = null;
    selectedId = null;
    selection.clear();
    listEl?.scrollTo(0, 0);
  }

  async function applySelection(action: "favorite" | "enabled", value: boolean) {
    if (busy) return;
    busy = true;
    const targets = checked;
    const failed = await updateAutomationSelection(targets, action, value, ({ automation }) =>
      action === "favorite" ? store.setFavorite(automation.id, value) : store.setEnabled(automation.id, value),
    );
    for (const row of targets) if (!failed.has(row)) selection.ids.delete(row.automation.id);
    if (failed.size) toasts.error(`Could not update ${failed.size} of ${targets.length} automations`);
    busy = false;
  }

  $effect(() => {
    if (open) {
      query = "";
      statusFilter = "all";
      host = "";
      trigger = "";
      sortMode = "last";
      const focusId = focusedAutomationId;
      if (focusId) {
        const scopeServerIds = untrack(() => machineIds);
        void store.loadHosts(scopeServerIds).then(() => {
          const target = store
            .itemsForHosts(scopeServerIds)
            .find((automation) => automation.id === focusId);
          if (!open || focusedAutomationId !== focusId) return;
          if (target) void revealResult(target);
          else toasts.error("This automation is no longer available.");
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
      if (selection.active) selection.clear();
      else if (view.kind === "edit") backToList();
      else if (paneOpen) session.router.close("automation");
      else if (expandedId) expandedId = null;
      else close();
    },
    { enabled: () => open },
  );
  useKeybinding("automations.clone", () => {
    const selected = visible.find(row => row.automation.id === selectedId)?.automation;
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
      session.openAutomationBuilder(null, { serverId: host || undefined });
      return;
    }
    view = { kind: "edit", automation: null };
  }
  function startEdit(a: Automation) {
    selectedId = a.id;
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
    host = "";
    trigger = "";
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
    void foldersStore.removeProject(option.key);
  }

  function clearFilters() {
    session.setProjectPageScope({ kind: "all" });
    query = "";
    statusFilter = "all";
    host = "";
    trigger = "";
    searchEl?.focus();
  }

  function clearMenuFilters() {
    host = "";
    trigger = "";
    if (scopeKey) selectProject(null);
  }

  function may(a: Automation, verb: ResourceVerb): boolean {
    return hosts.get(store.hostFor(a.id))?.me.may(verb, { kind: "automation", id: a.id, role: a.role }) ?? true;
  }

  function mayClone(a: Automation): boolean {
    return hosts.get(store.hostFor(a.id))?.me.may("host.use") ?? true;
  }

  async function toggleEnabled(a: Automation) {
    if (!may(a, "edit")) return;
    await store.setEnabled(a.id, !a.enabled);
  }

  async function runNow(a: Automation) {
    if (!may(a, "drive")) return;
    await store.runNow(a.id);
  }

  async function cancelRun(a: Automation) {
    if (!may(a, "drive")) return;
    await store.cancel(a.id);
  }

  async function toggleFavorite(a: Automation) {
    if (!may(a, "edit")) return;
    await store.setFavorite(a.id, !a.favorite);
  }

  async function cloneAutomation(a: Automation) {
    if (!mayClone(a)) return;
    try {
      openSeeded(await store.clone(a.id));
    } catch (error) {
      toasts.error("Couldn't clone automation", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function deleteAutomations(automations: Automation[]) {
    const pending = store.softRemove(automations.filter(a => may(a, "edit")).map(a => a.id));
    if (!pending.length) return;
    const ids = new Set(pending.map(entry => entry.id));
    for (const id of ids) selection.ids.delete(id);
    if (selectedId && ids.has(selectedId)) selectedId = null;
    session.router.closeSurfacesWhere(ref =>
      ref.name === "automation" && ref.params.automationId !== null && ids.has(ref.params.automationId),
    );
    const label = pending.length === 1 ? "Automation deleted" : `${pending.length} automations deleted`;
    toasts.undo(label, () => store.restorePending(pending), {
      onDismiss: async () => {
        const failed = await store.commitPending(pending);
        if (failed) toasts.error(failed === 1 ? "Could not delete 1 automation" : `Could not delete ${failed} automations`);
      },
    });
  }

  function openAutomationContextMenu(event: MouseEvent, automation: Automation) {
    event.preventDefault();
    event.stopPropagation();
    selectedId = automation.id;
    const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null;
    automationContextMenu = {
      automation,
      x: event.clientX || anchor?.left || 0,
      y: event.clientY || anchor?.bottom || 0,
    };
  }

  function moveFocus(target: HTMLElement, step: number) {
    if (!visible.length) return;
    const id = target.dataset.automation ?? selectedId;
    const index = visible.findIndex(row => row.automation.id === id);
    const next = Math.max(0, Math.min(visible.length - 1, index + step));
    selectedId = visible[next].automation.id;
    listEl?.querySelectorAll<HTMLButtonElement>("[data-automation]")[next]?.focus();
  }

  function onListKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || automationContextMenu || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest<HTMLElement>("[data-automation]");
    if (target !== searchEl && !button) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveFocus(button ?? target, e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (!button) return;
    const a = editable.find(row => row.automation.id === button.dataset.automation)?.automation;
    if (!a || e.repeat) return;
    if (e.key.toLowerCase() === "x") {
      e.preventDefault();
      selection.toggle(a.id, e);
    } else if (e.key === " " && !a.archivedAt) {
      e.preventDefault();
      void toggleEnabled(a);
    }
  }
</script>

{#snippet filterBar()}
  <ListFilterBar
    bind:query
    bind:searchEl
    compactText
    placeholder="Search by name, project, or folder"
    neutral
    activeCount={Number(!!host) + Number(!!trigger) + Number(!!scopeKey)}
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
      {#if machines.length > 1 || host}
        <HostFilterGroup
          label="Host"
          options={[allHostsOption(""), ...hostDisplay.rows(machines, (machine) => machine.value).map((machine) => hostOptionForId(machine.value, machine.label, serversStore))]}
          selected={[host]}
          canPin
          onSelect={(id) => (host = id)}
        />
      {/if}
      <ListFilterGroup
        label="Schedule"
        options={[{value: "", label: "All schedules"}, ...automationTriggers]}
        selected={[trigger]}
        onChange={(next) => (trigger = next[0])}
      />
    {/snippet}
    {#snippet trailing()}
      <ListSortMenu bind:value={sortMode} options={automationSorts} ariaLabel="Sort automations" />
    {/snippet}
  </ListFilterBar>
{/snippet}

{#if open}
  <div
    class="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-chrome-dense focus:outline-none"
    role="dialog"
    onkeydown={onListKeydown}
    aria-label="Automations"
    tabindex="-1"
  >
    {#if view.kind === "edit"}
      {#if view.automation}
        <AutomationBuilder automation={view.automation} onDone={backToList} />
      {:else}
        <AutomationLaunchpad originServerId={host || undefined} onOpen={startEdit} onClose={backToList} />
      {/if}
    {:else}
      <ListPage
        page="automations"
        onRefresh={() => void store.loadHosts(machineIds)}
        refreshing={store.loading}
        syncedAt={synced.at}
        primaryAction={{ label: "New automation", compact: true, run: startCreate }}
        onClose={close}
        toolbarFilters
        contentOwnsScroll
        filters={showEmpty ? undefined : filterBar}
      >
        <div class="@container mx-auto flex h-full w-full max-w-[55rem] flex-col">
          {#if error}
            <div role="alert" class="flex items-center gap-3 py-2 text-workspace-chrome">
              {error}
              <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => void store.loadHosts(machineIds)}>Retry</button>
            </div>
          {/if}
          {#if isInitialLoading}
            <ListSkeleton plan={[[52, 38, 44, 30]]} identWidth={110} />
          {:else if showEmpty}
            <ListEmpty title="No automations yet">
              Choose New automation to describe a task, use a template, or set it up manually.
            </ListEmpty>
          {:else if hostItems.length}
            <AutomationViews bind:value={statusFilter} counts={results.counts} />
            {#if results.rows.length === 0}
              <ListEmpty title="No automations match.">
                Try a different search or filter.
                {#snippet actions()}
                  <button type="button" class={PAGE_SECONDARY_BTN} onclick={clearFilters}>Clear filters</button>
                {/snippet}
              </ListEmpty>
            {:else}
              <div class="flex min-h-0 flex-1 flex-col">
                <h2 class="m-0 py-3 text-workspace-chrome font-medium">{sortMode === "last" ? "Latest runs" : automationSorts.find(sort => sort.value === sortMode)?.label}</h2>
                <div bind:this={listEl} class="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] {selection.active ? 'pb-28' : ''}">
                  <ul aria-label="Automations">
                    {#each visible as row (row.automation.id)}
                      {@const a = row.automation}
                      <AutomationRow
                        {...row}
                        canDrive={may(a, "drive")}
                        expanded={expandedId === a.id}
                        onEdit={startEdit}
                        onRun={runNow}
                        onCancel={cancelRun}
                        onEnable={toggleEnabled}
                        canEdit={may(a, "edit")}
                        recentRuns={store.recentRuns.get(a.id) ?? []}
                        {now}
                        {selection}
                        selected={selectedId === a.id}
                        onOpen={toggleResult}
                        onContextMenu={openAutomationContextMenu}
                      />
                    {/each}
                  </ul>
                </div>
              </div>
              <footer class="flex h-12 shrink-0 items-center justify-end gap-2 text-chrome-dense">
                <div class="mr-auto flex items-center gap-2 @max-[32rem]:hidden pointer-coarse:hidden">
                  {#each [["↑ ↓", "Move"], ["↵", "Open"], ["X", "Select"], paneOpen ? ["Esc", "Close pane"] : ["⇧ Click", "Select range"]] as hint}
                    <span class="flex items-center gap-1.5 @max-[36rem]:last:hidden"><kbd class="rounded bg-[var(--wash-1)] px-1.5 font-sans">{hint[0]}</kbd>{hint[1]}</span>
                  {/each}
                </div>
                {#if lastPage}
                  <span class="tabular-nums">{start + 1}–{start + visible.length} of {results.rows.length}</span>
                  <button type="button" class="grid size-7 cursor-pointer place-items-center rounded-md hover:bg-[var(--wash-2)] disabled:opacity-35" disabled={!start} aria-label="Previous page" onclick={() => changePage(start / pageSize - 1)}><ChevronLeft size={15} /></button>
                  <button type="button" class="grid size-7 cursor-pointer place-items-center rounded-md hover:bg-[var(--wash-2)] disabled:opacity-35" disabled={start / pageSize === lastPage} aria-label="Next page" onclick={() => changePage(start / pageSize + 1)}><ChevronRight size={15} /></button>
                {:else}
                  {results.rows.length} {results.rows.length === 1 ? "result" : "results"}
                {/if}
              </footer>
            {/if}
            {#if selection.active}
              <ListBulkBar {selection}>
                {#if busy}
                  <span role="status">Updating…</span>
                {:else}
                  <ListBulkAction onclick={() => void applySelection("favorite", !allStarred)}>
                    <Star size={14} /> {allStarred ? "Unstar" : "Star"}
                  </ListBulkAction>
                  {#if statusFilter !== "archived"}
                    <ListBulkAction onclick={() => void applySelection("enabled", !pause)}>
                      {#if pause}<Pause size={14} /> Pause{:else}<Play size={14} /> Resume{/if}
                    </ListBulkAction>
                  {/if}
                  <ListBulkAction onclick={() => deleteAutomations(checked.map(row => row.automation))}>
                    <span class="inline-flex items-center gap-1 text-destructive"><Trash2 size={14} /> Delete</span>
                  </ListBulkAction>
                {/if}
              </ListBulkBar>
            {/if}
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
          onDelete={() => deleteAutomations([menuAutomation])}
          onClose={() => (automationContextMenu = null)}
        />
      {/if}
    {/if}
  </div>
{/if}

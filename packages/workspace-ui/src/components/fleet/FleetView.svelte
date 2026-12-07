<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { onMount, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { CircleArrowUp, Pause, Plus, Radar, Radio, Search } from "@lucide/svelte";
  import { reachedMachines } from "@solus/client-core/reached-machines";
  import { isSessionBusyStatus } from "@solus/contracts/types";
  import { hostRoutesStore } from "../connections/host-routes.store.svelte";
  import { reachedMachinesStore, type ReachHost } from "../connections/reached-machines.store.svelte";
  import { getWorkspaceContext, managedHostsStore, serversStore } from "../../contexts";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { toasts } from "../../lib/toasts";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import { outsideApps } from "../connections/outside-apps/outside-apps.svelte";
  import HostDirectory from "../servers/HostDirectory.svelte";
  import { hostOnboardingStore } from "../servers/host-onboarding.store.svelte";
  import { hostSetupStore } from "../servers/host-setup.store.svelte";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import FleetAttention from "./FleetAttention.svelte";
  import FleetHostMenu from "./FleetHostMenu.svelte";
  import { openHostSettings } from "../connections/lib/sharing-access";
  import FleetMap from "./FleetMap.svelte";
  import FleetMapDetails from "./FleetMapDetails.svelte";
  import FleetMapFooter from "./FleetMapFooter.svelte";
  import FleetRouteTree from "./FleetRouteTree.svelte";
  import FleetLoad from "./FleetLoad.svelte";
  import FleetZoneDetail from "./FleetZoneDetail.svelte";
  import { addWslDistroStore } from "../servers/add-wsl-distro.store.svelte";
  import { openSshAdd } from "./add-machine";
  import { askAgentAboutHosts } from "./ask-agent";
  import { discoverStore } from "./discover.store.svelte";
  import { fleetStore } from "./fleet.store.svelte";
  import { machineMatches, machinesByZone, ZONES, type FleetMachine, type FleetZoneId, type TileColorMode } from "./lib/fleet-model";
  import { foundStop } from "./lib/fleet-keys";
  import { introduceBlock, isTwoWay, reachEdgeId, reachEdges, type ReachEdge } from "./lib/fleet-reach";
  import { hostAskOf } from "./lib/host-agent";

  const workspace = getWorkspaceContext();

  let view = $state<"map" | "list">("map");
  let showHidden = $state(false);
  const hiddenCount = $derived(serversStore.servers.filter((host) => hostDisplay.has("hidden", host.id)).length);
  let colorMode = $state<TileColorMode>("status");
  let query = $state("");
  let pointedId = $state<string | null>(null);
  let pointedFoundKey = $state<string | null>(null);
  let openZoneId = $state<FleetZoneId | null>(null);
  let selectedId = $state<string | null>(null);
  let selectedEdgeId = $state<string | null>(null);
  const pickedIds = new SvelteSet<string>();
  let findIndex = $state(-1);
  let isIntroducing = $state(false);
  let introducing = $state<{ sourceId: string; targetIds: string[] } | null>(null);
  let fleetMap = $state<ReturnType<typeof FleetMap> | null>(null);
  let isPaused = $state(false);
  let isInView = $state(true);
  let isWindowVisible = $state(document.visibilityState === "visible");
  let root = $state<HTMLElement | null>(null);

  const busyByHost = $derived.by(() => {
    const busy = new Map<string, number>();
    for (const session of Object.values(workspace.sessions.byId)) {
      if (!isSessionBusyStatus(session.status)) continue;
      const serverId = runHost(session.run);
      busy.set(serverId, (busy.get(serverId) ?? 0) + 1);
    }
    return busy;
  });
  const allMachines = $derived(fleetStore.machines(busyByHost));
  const machines = $derived(hostDisplay.rows(allMachines, (machine) => machine.serverId));
  const byId = $derived(new Map(machines.map((machine) => [machine.serverId, machine])));
  const focusId = $derived(pointedId);
  const focused = $derived(byId.get(focusId ?? "") ?? null);
  const selected = $derived(byId.get(selectedId ?? "") ?? null);
  const picked = $derived(machines.filter((machine) => pickedIds.has(machine.serverId)));

  const isOwner = (serverId: string) => hosts.get(serverId).me.principal === "local-owner" && hosts.get(serverId).me.may("host.local.reach");
  const owned = $derived(allMachines.filter((machine) => (machine.zone === "own" || machine.zone === "device") && machine.state !== "unreachable" && isOwner(machine.serverId)));
  const ownedIds = $derived(owned.map((machine) => machine.serverId).join("\n"));
  const serverIdByInstallation = $derived(new Map(machines.flatMap((machine) => (machine.installationId ? [[machine.installationId, machine.serverId] as const] : []))));
  const edges = $derived(reachEdges(
    owned.filter((machine) => byId.has(machine.serverId)).map((machine) => ({
      serverId: machine.serverId,
      reached: reachedMachines(reachedMachinesStore.pairingsByServer.get(machine.serverId) ?? null, reachedMachinesStore.introductionsByServer.get(machine.serverId) ?? null, Date.now()),
    })),
    (installationId) => serverIdByInstallation.get(installationId),
  ));
  const selectedEdge = $derived(edges.find((edge) => edge.id === selectedEdgeId) ?? null);
  const blockOf = (serverId: string) => {
    const machine = byId.get(serverId);
    return machine ? introduceBlock(machine, isOwner(serverId)) : "This host is not on the map.";
  };
  const labelOf = (serverId: string) => byId.get(serverId)?.label ?? serverId;
  const candidatesFor = (serverId: string) => {
    const twoWay = new Set(edges.filter(isTwoWay).map((edge) => edge.id));
    return machines.filter((machine) => machine.serverId !== serverId && !blockOf(machine.serverId) && !twoWay.has(reachEdgeId(serverId, machine.serverId)));
  };
  const findMatches = $derived(query.trim() ? machines.filter((machine) => machineMatches(machine, query)) : []);
  let hostMenu = $state<{ serverId: string; x: number; y: number } | null>(null);
  const menuMachine = $derived(machines.find((machine) => machine.serverId === hostMenu?.serverId) ?? null);
  const pointedFound = $derived(discoverStore.found.find((machine) => machine.key === pointedFoundKey) ?? null);
  const openZone = $derived(ZONES.find((zone) => zone.id === openZoneId) ?? null);
  const withUpdate = $derived(machines.filter((machine) => machine.hasUpdate).map((machine) => machine.serverId));
  const matchCount = $derived(machines.filter((machine) => machineMatches(machine, query)).length);
  const foundCount = $derived(discoverStore.found.length);
  const isLive = $derived(view === "map" && isInView && isWindowVisible && !isPaused);
  const serverIds = $derived(allMachines.map((machine) => machine.serverId).join("\n"));

  onMount(() => {
    void serversStore.refreshDirectory();
    void hostSetupStore.probeUnprobedOnline(serversStore.executionServers);
    const stopDiscover = discoverStore.watch();
    const observer = new IntersectionObserver(([entry]) => (isInView = entry?.isIntersecting ?? true), { threshold: 0.05 });
    if (root) observer.observe(root);
    const onVisibility = () => (isWindowVisible = document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopDiscover();
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });

  $effect(() => {
    if (view !== "map" || !ownedIds) return;
    const ids = ownedIds.split("\n");
    return untrack(() => {
      const stops = ids.map((serverId) => reachedMachinesStore.watch(serverId));
      return () => stops.forEach((stop) => stop());
    });
  });

  $effect(() => {
    if (!isLive || !serverIds) return;
    const ids = serverIds.split("\n");
    return untrack(() => fleetStore.hold(ids));
  });

  function fix(machine: FleetMachine) {
    const action = machine.problem?.action;
    if (action === "retry") fleetStore.retryHosts([machine.serverId]);
    else if (action === "start") fleetStore.startHosts([machine.serverId]);
    else if (action === "pair-again") void serversStore.pairAgain(machine.serverId, machine.address ?? "");
  }

  function activate(serverId: string, isAdding: boolean) {
    if (isAdding) {
      if (pickedIds.has(serverId)) pickedIds.delete(serverId);
      else pickedIds.add(serverId);
      return;
    }
    if (selectedId === serverId) {
      connectionsNav.open(serverId);
      return;
    }
    selectedEdgeId = null;
    selectedId = serverId;
  }

  function select(serverId: string | null) {
    selectedEdgeId = null;
    selectedId = serverId;
  }

  function selectEdge(edgeId: string) {
    selectedId = null;
    selectedEdgeId = edgeId;
  }

  function clearSelection() {
    selectedId = null;
    selectedEdgeId = null;
    pickedIds.clear();
  }

  function reachHost(serverId: string): ReachHost | null {
    const machine = byId.get(serverId);
    return machine?.installationId ? { serverId, installationId: machine.installationId, label: machine.label } : null;
  }

  async function introduce(sourceId: string, targetIds: string[], skipped: string[] = []) {
    const source = reachHost(sourceId);
    if (!source || isIntroducing) return;
    isIntroducing = true;
    introducing = { sourceId, targetIds };
    const done: string[] = [];
    const failed: string[] = [];
    for (const targetId of targetIds) {
      const target = reachHost(targetId);
      if (!target) continue;
      try {
        await reachedMachinesStore.introduce(source, target);
        done.push(target.label);
      } catch (error) {
        failed.push(`${target.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    isIntroducing = false;
    introducing = null;
    pickedIds.clear();
    if (done.length) toasts.success(`Introduced ${source.label} to ${done.join(", ")}`, { description: "Agents on each can now start sessions on the other." });
    if (failed.length) toasts.error(`Could not introduce ${source.label}`, { description: failed.join("\n") });
    if (skipped.length) toasts.info("Some hosts were left out", { description: skipped.join("\n") });
  }

  async function forget(edge: ReachEdge) {
    const [a, b] = [reachHost(edge.a), reachHost(edge.b)];
    if (!a || !b || isIntroducing) return;
    isIntroducing = true;
    try {
      await reachedMachinesStore.forget(a, b, isOwner);
      selectedEdgeId = null;
      toasts.success(`${a.label} and ${b.label} no longer reach each other`, { description: "Introduce them again to undo this." });
    } catch (error) {
      toasts.error("Could not forget the introduction", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      isIntroducing = false;
    }
  }

  function addFound(key: string) {
    const machine = discoverStore.found.find((entry) => entry.key === key);
    if (!machine) return;
    if (machine.kind === "wsl") return void addWslDistroStore.add(machine.windowsHostId, machine.distro);
    if (machine.kind === "ssh") return openSshAdd(machine.sshTarget);
    hostOnboardingStore.openForDiscovered(machine.server);
  }

  function removeMachine(machine: FleetMachine) {
    if (!machine.isCloud) {
      serversStore.removeWithUndo(machine.serverId);
      return;
    }
    const question = machine.hasManagedCompute
      ? `Delete ${machine.label} and its disk? This cannot be undone.`
      : `Remove ${machine.label} from the organization?`;
    if (!confirm(question)) return;
    void managedHostsStore.delete(machine.serverId);
  }

  function findNext(step: 1 | -1) {
    findIndex = findIndex === -1 && step === -1 ? -1 : findIndex + step;
    const target = foundStop(findMatches, findIndex);
    if (target) fleetMap?.goTo(target.serverId);
  }

  function openHostMenu(event: MouseEvent) {
    const hostElement = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-host-id]") : null;
    const serverId = hostElement?.dataset.hostId;
    if (!hostElement || !serverId) return;
    event.preventDefault();
    const box = hostElement.getBoundingClientRect();
    const hasPointer = event.clientX !== 0 || event.clientY !== 0;
    hostMenu = { serverId, x: hasPointer ? event.clientX : box.left + box.width / 2, y: hasPointer ? event.clientY : box.bottom };
  }
</script>

<div bind:this={root} class="flex flex-col gap-10">
  <div class="flex flex-col gap-4">
    <p class="max-w-xl text-[0.8125rem] text-pretty text-(--solus-text-secondary)">Every machine your agents can run on, and how this device reaches it.</p>
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div class="flex gap-1" role="tablist" aria-label="View">
        {#each [["map", "Map"], ["list", "List"]] as const as [value, label] (value)}
          <button
            type="button"
            role="tab"
            aria-selected={view === value}
            onclick={() => (view = value)}
            class="inline-flex h-[1.625rem] items-center rounded-full px-2.5 text-workspace-chrome text-muted-foreground hover:bg-(--wash-1) hover:text-foreground aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
          >{label}</button>
        {/each}
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        {#if hiddenCount}
          <Button variant="ghost" size="sm" aria-pressed={view === "list" && showHidden} onclick={() => {
            showHidden = view !== "list" || !showHidden;
            view = "list";
          }}>{view === "list" && showHidden ? "Hide hidden hosts" : `Show hidden hosts (${hiddenCount})`}</Button>
        {/if}
        {#if withUpdate.length}
          <Button variant="ghost" size="sm" onclick={() => fleetStore.updateHosts(withUpdate)}><CircleArrowUp size={14} />Update {withUpdate.length}</Button>
        {/if}
        <Button size="sm" onclick={() => connectionsNav.openAdd()}><Plus size={14} />Add machine</Button>
      </div>
    </div>
  </div>

  {#if view === "list"}
    <HostDirectory {showHidden} />
  {:else}
    <FleetLoad {machines} onOpen={(serverId) => connectionsNav.open(serverId)} onShowAll={() => (view = "list")} />

    <section class="flex flex-col gap-3">
      <div class="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 class="text-base font-medium tracking-[-0.01em] text-foreground">Map</h2>
        <div class="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Color tiles by">
          {#each [
            ["status", "Status", "Color host tiles by status"],
            ["cpu", "CPU", "Color host tiles by CPU usage"],
            ["sessions", "Sessions", "Color host tiles by the number of running sessions"],
          ] as const as [value, label, tooltip] (value)}
            <Tooltip.Root delayDuration={150}>
              <Tooltip.Trigger
                type="button"
                role="radio"
                aria-checked={colorMode === value}
                onclick={() => (colorMode = value)}
                class="inline-flex h-[1.625rem] items-center rounded-full px-2.5 text-[0.8125rem] text-muted-foreground hover:bg-(--wash-1) hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
              >{label}</Tooltip.Trigger>
              <Tooltip.Content value={tooltip} />
            </Tooltip.Root>
          {/each}
          <Tooltip.Root delayDuration={150}>
            <Tooltip.Trigger
              type="button"
              aria-pressed={!isPaused}
              aria-label={isPaused ? "Resume live updates" : "Pause live updates"}
              onclick={() => (isPaused = !isPaused)}
              class="grid size-[1.625rem] place-items-center rounded-full hover:bg-(--wash-1) {isLive ? 'text-(--success)' : 'text-muted-foreground hover:text-foreground'}"
            >{#if isLive}<Radio size={14} />{:else}<Pause size={14} />{/if}</Tooltip.Trigger>
            <Tooltip.Content value={isPaused ? "Resume live updates" : isLive ? "Pause live updates" : "Live updates pause when the map is out of view"} />
          </Tooltip.Root>
          <Tooltip.Root delayDuration={150}>
            <Tooltip.Trigger
              type="button"
              aria-disabled={discoverStore.isScanning}
              aria-label={discoverStore.isScanning ? "Scanning for machines" : "Scan for machines"}
              onclick={() => { if (!discoverStore.isScanning) void discoverStore.scan(); }}
              class="inline-flex h-[1.625rem] items-center gap-1.5 rounded-full px-2 text-[0.8125rem] text-muted-foreground tabular-nums hover:bg-(--wash-1) hover:text-foreground aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
            >
              <Radar size={14} class={discoverStore.isScanning ? "animate-pulse motion-reduce:animate-none" : ""} />
              {#if foundCount}{foundCount}{/if}
            </Tooltip.Trigger>
            <Tooltip.Content value={discoverStore.isScanning
              ? "Scanning the local network and Tailscale. Checking WSL and SSH settings."
              : `Scan for machines${foundCount ? ` · ${foundCount} found` : ""}`} />
          </Tooltip.Root>
        </div>
      </div>
      <label class="flex h-8 items-center gap-2 rounded-lg border border-border/60 bg-background px-2.5 text-muted-foreground focus-within:border-(--solus-status-running)/45">
        <Search size={14} />
        <input
          name="find-host"
          bind:value={query}
          oninput={() => (findIndex = -1)}
          onkeydown={(event) => {
            if (event.key !== "Enter" || view !== "map") return;
            event.preventDefault();
            findNext(event.shiftKey ? -1 : 1);
          }}
          placeholder="Find a host, organization, or system"
          aria-label="Find a host. Enter goes to the next match."
          class="min-w-0 flex-1 bg-transparent text-workspace-chrome text-foreground outline-none placeholder:text-muted-foreground max-sm:text-base"
        />
        {#if query.trim()}<span class="text-chrome-dense tabular-nums">{#if findIndex >= 0 && matchCount}{(((findIndex % matchCount) + matchCount) % matchCount) + 1} of {/if}{matchCount} found</span>{/if}
      </label>

      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div oncontextmenu={openHostMenu} class="@container/fleet overflow-hidden rounded-xl border border-border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_12px_-6px_rgb(0_0_0/0.08)] dark:bg-card dark:shadow-none">
        {#if openZone}
          <FleetZoneDetail
            zone={openZone}
            machines={machinesByZone(machines)[openZone.id]}
            {colorMode}
            {query}
            {focusId}
            onPoint={(serverId) => (pointedId = serverId)}
            onOpen={(serverId) => connectionsNav.open(serverId)}
            onBack={() => (openZoneId = null)}
          />
        {:else}
          <div class="@max-[37.5rem]/fleet:hidden">
            <FleetMap
              bind:this={fleetMap}
              {machines}
              found={discoverStore.found}
              onAddFound={addFound}
              answers={fleetStore.answers}
              {colorMode}
              {query}
              {isLive}
              {edges}
              {pointedId}
              selectedId={selected?.serverId ?? null}
              {pickedIds}
              selectedEdgeId={selectedEdge?.id ?? null}
              routesOf={(serverId) => hostRoutesStore.statesFor(serverId)}
              {isOwner}
              onPoint={(serverId) => (pointedId = serverId)}
              onActivate={activate}
              onSelect={select}
              onPick={(serverIds) => serverIds.forEach((serverId) => pickedIds.add(serverId))}
              onClearSelection={clearSelection}
              onSelectEdge={selectEdge}
              onOpenZone={(zone) => (openZoneId = zone)}
              onAdd={(way) => connectionsNav.openAdd(way)}
              onStart={(serverId) => fleetStore.startHosts([serverId])}
              onPointFound={(key) => (pointedFoundKey = key)}
              onRetry={(zone) => fleetStore.retryZone(zone)}
              {introducing}
              onIntroduce={(sourceId, targetIds, skipped) => void introduce(sourceId, targetIds, skipped)}
              onOpenMenu={(serverId, x, y) => (hostMenu = { serverId, x, y })}
            />
          </div>
          <div class="@min-[37.5rem]/fleet:hidden">
            <FleetRouteTree
              {machines}
              {colorMode}
              {query}
              {foundCount}
              answers={fleetStore.answers}
              onRetry={(zone) => fleetStore.retryZone(zone)}
              onPoint={(serverId) => (pointedId = serverId)}
              onOpen={(serverId) => connectionsNav.open(serverId)}
              onOpenZone={(zone) => (openZoneId = zone)}
              onAddFound={() => connectionsNav.openAdd("nearby")}
            />
          </div>
        {/if}
        {#if selected || selectedEdge || picked.length}
          <FleetMapDetails
            {selected}
            edge={selectedEdge}
            {picked}
            routes={selected ? hostRoutesStore.statesFor(selected.serverId) : []}
            reaches={selected ? edges.filter((edge) => edge.a === selected.serverId || edge.b === selected.serverId) : []}
            candidates={selected ? candidatesFor(selected.serverId) : []}
            canIntroduce={(serverId) => !blockOf(serverId)}
            {isOwner}
            {labelOf}
            isBusy={isIntroducing}
            onOpen={(serverId) => connectionsNav.open(serverId)}
            onFix={fix}
            onSelect={select}
            onSelectEdge={selectEdge}
            onIntroduce={(sourceId, targetIds) => void introduce(sourceId, targetIds)}
            onForget={(edge) => void forget(edge)}
            onClear={clearSelection}
          />
        {:else}
          <FleetMapFooter
            machine={focused}
            found={pointedFound}
            {colorMode}
            routes={focused ? hostRoutesStore.statesFor(focused.serverId) : []}
            onFix={fix}
          />
        {/if}
      </div>
    </section>

    {#if hostMenu && menuMachine}
      <FleetHostMenu
        x={hostMenu.x}
        y={hostMenu.y}
        machine={menuMachine}
        candidates={blockOf(menuMachine.serverId) ? [] : candidatesFor(menuMachine.serverId)}
        onIntroduce={(targetId) => void introduce(menuMachine.serverId, [targetId])}
        onAsk={() => askAgentAboutHosts(workspace, [menuMachine], hostAskOf(menuMachine))}
        onOpen={() => connectionsNav.open(menuMachine.serverId)}
        onNewSession={() => workspace.drafts.openSessionDraft({ freshTask: true, serverId: menuMachine.serverId, via: "click" })}
        onConnectApps={() => openHostSettings(workspace.router, menuMachine.serverId, "sharing")}
        onCopyMcpAddress={() => void outsideApps.copyMcpAddress(menuMachine.serverId, (serverId) => openHostSettings(workspace.router, serverId, "sharing"))}
        onOpenSharing={() => openHostSettings(workspace.router, menuMachine.serverId, "sharing")}
        onRetry={() => fleetStore.retryHosts([menuMachine.serverId])}
        onStart={() => fleetStore.startHosts([menuMachine.serverId])}
        onStop={() => void managedHostsStore.stop(menuMachine.serverId)}
        onRestart={() => void managedHostsStore.restart(menuMachine.serverId)}
        onUpdate={() => fleetStore.updateHosts([menuMachine.serverId])}
        onRemove={() => removeMachine(menuMachine)}
        onClose={() => (hostMenu = null)}
      />
    {/if}

    <FleetAttention
      {machines}
      onOpen={(serverId) => connectionsNav.open(serverId)}
      onAsk={(row) => askAgentAboutHosts(workspace, machines.filter((machine) => row.serverIds.includes(machine.serverId)), row.kind)}
      onPairAgain={(serverId) => { const machine = machines.find((entry) => entry.serverId === serverId); if (machine) fix(machine); }}
    />
  {/if}
</div>

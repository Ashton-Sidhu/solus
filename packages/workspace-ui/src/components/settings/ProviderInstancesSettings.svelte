<script lang="ts">
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { untrack } from "svelte";
  import { providerListStatus } from "@solus/client-core/provider-instances";
  import { hostUpdatesStore } from "../../contexts/updates/host-updates.store.svelte";
  import { hostSetupStore } from "../servers/host-setup.store.svelte";
  import { antigravityListStatus } from "./lib/antigravity-list-status";
  import { newProviderInstance, type InstanceProvider, type ProviderInstance } from "@solus/contracts/provider-instances";
  import { providerInstancesStore } from "./provider-instances.store.svelte";
  import ProviderInstancesAdvanced from "./ProviderInstancesAdvanced.svelte";
  import ProviderInstanceAccount from "./ProviderInstanceAccount.svelte";
  import ProviderInstanceEditor from "./ProviderInstanceEditor.svelte";
  import ProviderLogo from "../servers/ProviderLogo.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { SlidersHorizontal } from "@lucide/svelte";
  import SettingsSelect from "./SettingsSelect.svelte";

  let { serverId }: { serverId: string } = $props();
  const client = $derived(providerInstancesStore.client(serverId));
  const view = $derived(providerInstancesStore.view(serverId));
  let selectedId = $state<string | null>(null);
  let adding = $state(false);
  let provider = $state<InstanceProvider>("codex");
  let displayName = $state("");
  const statusInterval = $derived(view.snapshot?.healthCheckSeconds ?? 0);
  let showShared = $state(false);
  const selected = $derived(
    view.snapshot?.instances.find((instance) => instance.id === selectedId)
      ?? view.snapshot?.instances.find((instance) => instance.id === view.snapshot?.selected["claude-code"])
      ?? view.snapshot?.instances[0],
  );
  $effect(() => {
    const hostId = serverId;
    return untrack(() => providerInstancesStore.watch(hostId));
  });
  $effect(() => {
    const id = showShared || selected?.provider === "antigravity" ? undefined : selected?.id;
    const seconds = statusInterval;
    if (id) return untrack(() => client.watchStatus(id, seconds));
  });
  const revision = $derived(view.snapshot?.revision ?? null);
  $effect(() => {
    if (revision === null) return;
    const target = client;
    return untrack(() => target.checkStatuses(checkableIds()));
  });
  function checkableIds(): string[] {
    return view.snapshot?.instances.filter((instance) => instance.enabled && instance.provider !== "antigravity").map((instance) => instance.id) ?? [];
  }
  function listStatus(instance: ProviderInstance): string {
    if (!instance.enabled) return "Off";
    if (instance.provider !== "antigravity") return providerListStatus(view.statuses.get(instance.id), !!view.error);
    return antigravityListStatus({
      version: hostUpdatesStore.providerUpdatesFor(serverId).find((status) => status.agent === "agy")?.installedVersion,
      seat: seatsStore.hasSeats.get(serverId) ? seatsStore.statusFor(serverId, "antigravity") : undefined,
      host: hostSetupStore.readinessByHost[serverId]?.agents.agy,
    });
  }
  async function refresh() {
    await client.load();
    client.checkStatuses(checkableIds());
  }
  async function add() {
    const snapshot = view.snapshot;
    if (!snapshot || !displayName.trim()) return;
    const instance = newProviderInstance(provider, crypto.randomUUID(), displayName.trim());
    const saved = await client.write({ expectedRevision: snapshot.revision, change: { kind: "save", instance } });
    if (saved) { selectedId = instance.id; showShared = false; adding = false; displayName = ""; }
  }
  async function remove() {
    if (!selected || !view.snapshot) return;
    const saved = await client.write({ expectedRevision: view.snapshot.revision, change: { kind: "remove", instanceId: selected.id } });
    if (saved) selectedId = null;
  }
</script>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-sm text-muted-foreground">Your private provider instances on this host. Each instance has its own login, runtime, and models.</p>
    <div class="flex items-center gap-2"><Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void refresh()} disabled={view.saving || view.loading}>Refresh</Button><Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => (adding = !adding)} disabled={!view.snapshot || view.saving}>{adding ? "Cancel" : "Add provider"}</Button></div>
  </div>
  {#if view.error}<p role="alert" class="text-sm text-destructive">{view.error}</p>{/if}
  {#if view.loading}<p role="status" class="text-sm text-muted-foreground">Loading your provider instances…</p>{/if}
  {#if adding}
    <form class="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4" onsubmit={(event) => { event.preventDefault(); void add(); }}>
      <SettingsSelect options={[{ value: "codex", label: "Codex" }, { value: "claude-code", label: "Claude Code" }]} value={provider} onSelect={(value) => (provider = value)} ariaLabel="New provider type" />
      <Input aria-label="New provider display name" placeholder="Display name" bind:value={displayName} maxlength={120} class="min-w-0 flex-1" />
      <Button type="submit" size="default" class="pointer-coarse:min-h-11" disabled={view.saving || !displayName.trim()}>Add</Button>
    </form>
  {/if}
  {#if view.snapshot}
    <div class="flex items-stretch gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--border)]" aria-label="Provider instances">
      {#each view.snapshot.instances as instance (instance.id)}
        <button type="button" aria-current={!showShared && selected?.id === instance.id ? "page" : undefined} onclick={() => { selectedId = instance.id; showShared = false; }}
          class="flex min-w-44 shrink-0 items-center gap-2.5 border-b-2 px-3 py-2 text-left text-workspace-chrome whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring {!showShared && selected?.id === instance.id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}">
          <ProviderLogo provider={instance.provider === "codex" ? "codex" : instance.provider === "antigravity" ? "agy" : "claude"} />
          <span class="flex flex-col gap-0.5">
            <span class="flex items-center gap-2">
              {instance.displayName}
              {#if view.snapshot.selected[instance.provider] === instance.id && view.snapshot.instances.filter((item) => item.provider === instance.provider).length > 1}<span class="rounded-full border border-border px-1.5 text-xs text-muted-foreground">Default</span>{/if}
            </span>
            <span class="text-xs text-muted-foreground tabular-nums">{listStatus(instance)}</span>
          </span>
        </button>
      {/each}
      <span class="mx-1 h-4 w-px shrink-0 self-center bg-border" aria-hidden="true"></span>
      <button type="button" aria-current={showShared ? "page" : undefined} onclick={() => (showShared = true)}
        class="flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-workspace-chrome whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring {showShared ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}">
        <SlidersHorizontal size={16} /> Shared settings
      </button>
    </div>
    {#if showShared}
      <p class="text-sm text-muted-foreground">These settings apply to every provider instance on this host.</p>
      <ProviderInstancesAdvanced snapshot={view.snapshot} {client} saving={view.saving} />
    {:else if selected}
      {@const canSelect = view.snapshot.selected[selected.provider] !== selected.id}
      {@const canRemove = selected.id !== selected.provider}
      {#if canSelect || canRemove}
        <div class="flex justify-end gap-2">
          {#if canSelect}<Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={view.saving || !selected.enabled} onclick={() => void client.write({ expectedRevision: view.snapshot!.revision, change: { kind: "select", instanceId: selected!.id } })}>Use for new sessions</Button>{/if}
          {#if canRemove}<Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" disabled={view.saving} onclick={() => void remove()}>Remove instance</Button>{/if}
        </div>
      {/if}
      {#key `${serverId}:${selected.id}`}
        {#if selected.provider === "antigravity"}
          <p class="text-sm text-muted-foreground">Sign in to Google Antigravity in Seats, above. agy keeps one sign-in for each person on this host.</p>
        {:else}
          <ProviderInstanceAccount instanceId={selected.id} codex={selected.provider === "codex"} browserOnHost={seatsStore.browserOnHost(serverId)} {client} {view} />
        {/if}
        <ProviderInstanceEditor {serverId} instance={selected} revision={view.snapshot.revision} {client} saving={view.saving} />
      {/key}
    {/if}
  {/if}
</div>

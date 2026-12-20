<script lang="ts">
  import { Dialog } from "bits-ui";
  import { onDestroy, type Snippet } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";
  import { Checkbox } from "../ui/checkbox";
  import { Button } from "../ui/button";
  import { bulkActions, type BulkAction, type BulkRow } from "./lib/mcp-bulk";

  interface Props {
    rows: BulkRow[];
    hostLabel: string;
    label: string;
    scopeName?: string;
    filter?: string;
    disabled?: boolean;
    startup?: boolean;
    onInstalled?: () => void;
    children: Snippet<[Snippet<[string]>]>;
  }
  let { rows, hostLabel, label, scopeName, filter, disabled = false, startup, onInstalled, children }: Props = $props();
  const selected = $derived.by(() => {
    // Reset selection when the filter changes without remounting expanded server rows.
    void filter;
    return new SvelteSet<string>();
  });
  const available = $derived(new Map(rows.filter(row => Object.keys(row.actions).length).map(row => [row.id, row])));
  const chosen = $derived([...available.values()].filter(row => selected.has(row.id)));
  const all = $derived(available.size > 0 && chosen.length === available.size);
  const controls = $derived(bulkActions.map(action => ({ action, targets: chosen.filter(row => row.actions[action]) })));
  let review = $state.raw<{ action: BulkAction; targets: BulkRow[] } | null>(null);
  const failures = new SvelteMap<string, string>();
  let running = $state(false);
  let stopped = $state(false);
  let done = $state(0);
  let disposed = false;
  onDestroy(() => { disposed = true; });

  function toggleAll() {
    const clear = all;
    selected.clear();
    if (!clear) for (const id of available.keys()) selected.add(id);
  }

  function close() {
    if (running) return;
    review = null;
    failures.clear();
    done = 0;
    stopped = false;
  }

  async function confirm() {
    if (!review || running || disabled) return;
    const { action, targets } = review;
    running = true;
    try {
      for (const row of targets) {
        if (stopped || disabled || disposed) break;
        const current = available.get(row.id);
        const run = current?.actions[action];
        try {
          if (!current || !run || current.version !== row.version || current.detail !== row.detail || current.name !== row.name)
            throw new Error("This server changed. Review it again.");
          await run();
          selected.delete(row.id);
        } catch (error) {
          failures.set(row.id, error instanceof Error ? error.message : "Could not change this server.");
        }
        done++;
      }
    } finally {
      running = false;
    }
  }
</script>

{#snippet pick(id: string)}
  {#if available.size > 1 || chosen.length}
    {@const row = available.get(id)}
    {#if row}
      <Checkbox checked={selected.has(id)} {disabled} aria-label="Select {row.name} · {row.detail}"
        onCheckedChange={(checked) => { if (checked) selected.add(id); else selected.delete(id); }} />
    {:else}
      <span class="size-4 shrink-0" aria-hidden="true"></span>
    {/if}
  {/if}
{/snippet}

{#if available.size > 1 || chosen.length}
  <div class="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 py-1">
    <label class="mr-auto flex items-center gap-3 text-chrome-dense text-muted-foreground pointer-coarse:min-h-11">
      <Checkbox checked={all} indeterminate={chosen.length > 0 && !all} {disabled}
        onCheckedChange={toggleAll} aria-label="Select all {label} servers shown" />
      {chosen.length ? `${chosen.length} selected` : onInstalled ? `Select all shown (${available.size})` : "Select all"}
    </label>
    {#if chosen.length}
      <Button size="sm" variant="ghost" class="pointer-coarse:min-h-11" onclick={() => selected.clear()}>Clear</Button>
      {#each controls as control (control.action)}
        {#if control.targets.length}
          <Button size="sm" variant={control.action === "Remove" ? "ghost" : control.action === "Add" ? "default" : "outline"}
            class="pointer-coarse:min-h-11 {control.action === 'Remove' ? 'text-destructive' : ''}" {disabled}
            onclick={() => { review = control; }}>{control.action} {control.targets.length === chosen.length ? "selected" : control.targets.length}</Button>
        {/if}
      {/each}
    {/if}
  </div>
{/if}
{@render children(pick)}

{#if review}
  {@const action = review.action}
  {@const total = review.targets.length}
  <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
      <Dialog.Content class="fixed inset-0 z-[10001] m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] flex-col gap-4 rounded-2xl bg-(--solus-popover-bg) p-5 text-workspace-chrome shadow-(--solus-popover-shadow)"
        onEscapeKeydown={(event) => { if (running) event.preventDefault(); }}
        onInteractOutside={(event) => { if (running) event.preventDefault(); }}>
        <div class="flex flex-col gap-1">
          <Dialog.Title class="font-medium break-words">{action} {total} {total === 1 ? "server" : "servers"} on {hostLabel}</Dialog.Title>
          <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
            {#if action === "Remove"}
              Agents lose access wherever these servers are used on this host. Solus stops their commands and removes saved values. Agent config files stay unchanged.
            {:else if action === "Add"}
              Add these addresses to {scopeName ?? "all projects"}. Finish any required sign-in individually under Installed.
            {:else if startup}
              {action === "Enable" ? "Your agents will try to start these servers again." : "Your agents will skip these servers at startup."} Their config files stay unchanged.
            {:else if action === "Start" || action === "Stop"}
              {action === "Start" ? "Run these commands on the host and load their tools." : "Stop these processes on the host. They can start again on next use."}
            {:else if scopeName}
              {action} these servers in {scopeName} only.
            {:else}
              {action} all {action === "Disable" ? "currently available" : ""} tools on these servers wherever they are used.
            {/if}
          </Dialog.Description>
        </div>
        <ul class="min-h-0 divide-y divide-border overflow-y-auto border-y border-border">
          {#each review.targets as row, index (row.id)}
            <li class="flex flex-col gap-1 py-2 break-words">
              <span class="font-medium">{row.name}</span>
              <span class="text-chrome-dense break-all text-muted-foreground">{row.detail}</span>
              {#if failures.has(row.id)}
                <span class="text-chrome-dense text-(--solus-status-error)">{failures.get(row.id)}</span>
              {:else if index < done}
                <span class="text-chrome-dense text-(--solus-status-complete)">Done</span>
              {/if}
            </li>
          {/each}
        </ul>
        <div class="flex flex-wrap items-center justify-end gap-2">
          {#if running || done}
            <span role="status" class="mr-auto text-chrome-dense text-muted-foreground">
              {#if running}
                {stopped ? "Stopping after this server…" : `${action} · ${Math.min(done + 1, total)} of ${total}`}
              {:else}
                {done - failures.size} succeeded{failures.size ? ` · ${failures.size} failed` : ""}{done < total ? ` · ${total - done} skipped` : ""}
              {/if}
            </span>
            {#if running}
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={stopped} onclick={() => { stopped = true; }}>{stopped ? "Stopping…" : "Stop batch"}</Button>
            {:else}
              <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={close}>Done</Button>
              {#if onInstalled && done > failures.size}
                <Button size="sm" class="pointer-coarse:min-h-11" onclick={onInstalled}>View installed</Button>
              {/if}
            {/if}
          {:else}
            <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" onclick={close}>Cancel</Button>
            <Button variant={action === "Remove" ? "destructive" : "default"} size="sm" class="pointer-coarse:min-h-11" {disabled} onclick={confirm}>{action} {total}</Button>
          {/if}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
{/if}

<script lang="ts">
  import { Dialog } from "bits-ui";
  import { X as XIcon } from "@lucide/svelte";
  import type { ApplyWindowView } from "@solus/client-core/apply-settings-session";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import { SearchField } from "../ui/search-field";
  import { applySettingsStore } from "./apply-settings.store.svelte";

  const SHORT_LIST = 5;

  let { view }: { view: ApplyWindowView } = $props();

  const noun = $derived(view.isProject ? "checkout" : "host");
  const count = (value: number) => `${value} ${noun}${value === 1 ? "" : "s"}`;
  const isApplying = $derived(view.phase === "applying");
  const isSearched = $derived(view.query.trim() !== "");
  const allLabel = $derived(isSearched ? `All ${view.rows.length} ${view.rows.length === 1 ? "match" : "matches"}` : `All ${count(view.targetCount)}`);
  const applyWindow = $derived(applySettingsStore.window);

  let showsAllSettings = $state(false);
  const shownSettings = $derived(
    showsAllSettings || view.settings.length <= SHORT_LIST + 1
      ? view.settings
      : view.settings.filter((setting, index) => index < SHORT_LIST || setting.isTicked),
  );

  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<Dialog.Root open onOpenChange={(open) => { if (!open) applySettingsStore.closeWindow(); }}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none" />
    <Dialog.Content
      data-testid="apply-settings-dialog"
      class="settings-controls fixed inset-0 z-[10001] m-auto flex h-fit max-h-[min(44rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-(--solus-tool-border) bg-(--solus-container-bg) text-workspace-chrome shadow-(--solus-popover-shadow) outline-none duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:mx-0 max-sm:mb-0 max-sm:max-h-[88dvh] max-sm:w-full max-sm:rounded-b-none max-sm:data-open:zoom-in-100 max-sm:data-open:slide-in-from-bottom-8"
    >
      <header class="flex shrink-0 items-start justify-between gap-3 px-6 pt-5 pb-3 max-sm:px-4">
        <div class="min-w-0">
          <Dialog.Title class="text-base font-medium text-foreground">{view.isProject ? "Apply to other checkouts" : "Apply to other hosts"}</Dialog.Title>
          <Dialog.Description class="truncate text-(--solus-text-secondary)">From {view.fromName}</Dialog.Description>
        </div>
        <Dialog.Close>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="-mr-2 text-muted-foreground pointer-coarse:tap-area" aria-label="Close" disabled={isApplying}><XIcon size={16} /></Button>
          {/snippet}
        </Dialog.Close>
      </header>

      <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-5 max-sm:px-4">
        {#if view.phase === "failed"}
          <div class="flex flex-col items-start gap-2 py-4">
            <p role="alert" class="text-destructive">Could not read the settings of {view.fromName}. {view.error}</p>
            <Button variant="outline" size="sm" onclick={() => void applyWindow?.load()}>Try again</Button>
          </div>
        {:else}
          <section aria-labelledby="apply-settings-list" class="flex flex-col">
            <h3 id="apply-settings-list" class="pb-1 text-chrome-dense text-(--solus-text-secondary)">Settings</h3>
            {#if view.phase === "loading"}
              <p role="status" class="py-1.5 text-(--solus-text-tertiary)">Reading settings…</p>
            {/if}
            {#each shownSettings as setting (setting.id)}
              <label class="flex min-w-0 cursor-pointer items-center gap-3 py-1.5 pointer-coarse:py-2.5">
                <Checkbox checked={setting.isTicked} disabled={isApplying} onCheckedChange={() => applyWindow?.toggleSetting(setting.id)} />
                <span class="min-w-0 flex-1 truncate text-foreground">{setting.label}</span>
                <span class="max-w-[45%] shrink-0 truncate text-(--solus-text-secondary)" title={setting.text}>{setting.text}</span>
              </label>
            {/each}
            {#if shownSettings.length < view.settings.length}
              <Button variant="ghost" size="sm" class="-ml-2 self-start text-(--solus-text-secondary) pointer-coarse:min-h-11" onclick={() => (showsAllSettings = true)}>
                Show {view.settings.length - shownSettings.length} more
              </Button>
            {/if}
          </section>

          <section aria-labelledby="apply-hosts-list" class="flex min-h-0 flex-col">
            <h3 id="apply-hosts-list" class="pb-1.5 text-chrome-dense text-(--solus-text-secondary)">{view.isProject ? "Checkouts" : "Hosts"}</h3>
            {#if view.targetCount > 5 || isSearched}
              <SearchField
                bind:value={() => view.query, (query) => applyWindow?.search(query)}
                placeholder={view.isProject ? "Search checkouts" : "Search hosts"}
                class="mb-1 basis-auto"
              />
            {/if}
            {#if view.targetCount > 1 && view.rows.length > 0}
              <label class="flex cursor-pointer items-center gap-3 border-b border-border/60 py-2 has-disabled:cursor-default pointer-coarse:py-2.5">
                <Checkbox
                  checked={view.allState === "all"}
                  indeterminate={view.allState === "some"}
                  disabled={isApplying || !view.canTickAll}
                  onCheckedChange={() => applyWindow?.toggleAll()}
                />
                <span class="text-foreground">{allLabel}</span>
              </label>
            {/if}
            <ul class="m-0 flex list-none flex-col p-0">
              {#each view.rows as row (row.key)}
                <li class="border-b border-border/40 last:border-b-0">
                  <label
                    title={row.title || undefined}
                    class="flex min-w-0 cursor-pointer items-center gap-3 py-2 has-disabled:cursor-default pointer-coarse:py-2.5"
                  >
                    <Checkbox
                      checked={row.isTicked}
                      disabled={isApplying || row.state === "loading" || row.state === "blocked"}
                      onCheckedChange={() => applyWindow?.toggleTarget(row.key)}
                    />
                    <span class="grid min-w-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.5fr)] items-baseline gap-x-3 max-sm:grid-cols-[minmax(0,1fr)_auto]">
                      <span class="flex min-w-0 flex-col">
                        <span class="truncate text-foreground {row.state === 'blocked' ? 'opacity-60' : ''}">{row.target.name}</span>
                        {#if row.target.detail && !view.isProject}<span class="truncate text-chrome-dense text-(--solus-text-tertiary)">{row.target.detail}</span>{/if}
                      </span>
                      <span class="truncate text-(--solus-text-secondary) max-sm:max-w-40 max-sm:text-right">
                        {#if row.state === "loading"}<span class="text-(--solus-text-tertiary)">Reading…</span>{:else}{row.now}{/if}
                      </span>
                      <span class="truncate text-(--solus-text-secondary) max-sm:col-span-2 max-sm:text-chrome-dense" title={row.note || undefined}>{row.note}</span>
                    </span>
                  </label>
                </li>
              {:else}
                <li class="py-3 text-(--solus-text-tertiary)">No {noun} matches</li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-4 border-t border-border/60 px-6 py-3.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-3 max-sm:px-4 max-sm:pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]">
        <div class="min-w-0" role="status">
          <p class="text-foreground tabular-nums">{view.tickedCount} of {view.targetCount} ticked</p>
          {#if view.leftOutText}<p class="text-pretty text-chrome-dense text-(--solus-text-secondary)">{view.leftOutText}</p>{/if}
        </div>
        <div class="flex shrink-0 justify-end gap-2">
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11 max-sm:flex-1" disabled={isApplying} onclick={() => applySettingsStore.closeWindow()}>Cancel</Button>
          <Button size="sm" class="pointer-coarse:min-h-11 max-sm:flex-1" disabled={!view.canApply} onclick={() => void applySettingsStore.apply()}>
            {isApplying ? "Applying…" : view.tickedCount > 0 ? `Apply to ${count(view.tickedCount)}` : "Apply"}
          </Button>
        </div>
      </footer>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

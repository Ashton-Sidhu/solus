<script lang="ts">
  import { Pencil as PencilIcon, RotateCcw as ArrowCounterClockwiseIcon, X as XIcon } from "@lucide/svelte";
  import Kbd from "../ui/Kbd.svelte";
  import { Button } from "../ui/button";
  import { SearchField } from "../ui/search-field";
  import { KEYBINDINGS, bindingsForScope, type BindingId } from "../../lib/keybindings/manifest";
  import { comboToAccelerator, defaultCombo, formatCombo, isMac } from "../../lib/keybindings/match";
  import { CURRENT_KEYS } from "../../lib/keybindings/key-platform";
  import {
    ALL_LISTED_SCOPES,
    KEYBINDING_CATEGORIES,
    conflictLabels,
    effectiveCombo,
    groupsForScope,
    isOverridden,
    matchesQuery,
    scopeLabel,
    withBinding,
    withBindingRemoved,
    withoutBinding,
  } from "../../lib/keybindings/editing";
  import { bindingCapture } from "../../lib/keybindings/capture.svelte";
  import type { BindingDef } from "../../lib/keybindings/types";
  import type { AppGlobalShortcuts, AppShortcutCombo } from "@solus/contracts/types";
  import { getSettingsContext, getClientShellContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { serverConnections } from "@solus/client-core/server-connections";
  import SettingsSection from "./SettingsSection.svelte";

  let { settingsQuery }: { settingsQuery: string } = $props();
  let shortcutQuery = $state("");
  const searchQuery = $derived(shortcutQuery || settingsQuery);

  function handleSearchKeydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !shortcutQuery) return;
    event.preventDefault();
    event.stopPropagation();
    shortcutQuery = "";
  }

  const settings = getSettingsContext();
  const shell = getClientShellContext();


  const conflicts = $derived(conflictLabels(settings.keybindings));

  function startBindingCapture(id: BindingId): void {
    bindingCapture.start(id, (combo) => {
      settings.setLayout("keybindings", withBinding(id, combo, settings.keybindings));
      requestInputFocus();
    });
  }

  function resetBinding(id: BindingId): void {
    if (!isOverridden(id, settings.keybindings)) return;
    settings.setLayout("keybindings", withoutBinding(id, settings.keybindings));
    requestInputFocus();
  }

  function removeBinding(id: BindingId): void {
    settings.setLayout("keybindings", withBindingRemoved(id, settings.keybindings));
    requestInputFocus();
  }

  function resetAll(): void {
    bindingCapture.cancel();
    settings.setLayout("keybindings", {});
    requestInputFocus();
  }

  function cancelCapture(): void {
    bindingCapture.cancel();
    requestInputFocus();
  }


  const DEFAULT_APP_SHORTCUTS: AppGlobalShortcuts = {
    toggle: CURRENT_KEYS.summonCombo,
  };

  let appShortcuts = $state<AppGlobalShortcuts>(DEFAULT_APP_SHORTCUTS);
  let appFailed = $state(false);

  const APP_SHORTCUT_LABEL = "Show / hide Solus";

  $effect(() => {
    if (!shell.supportsNativeSettings) return;
    let alive = true;
    serverConnections.localHostApi()
      ?.getAppGlobalShortcuts()
      .then((s) => { if (alive) appShortcuts = s; })
      .catch(() => {});
    return () => { alive = false; };
  });

  async function commitAppShortcut(combo: AppShortcutCombo): Promise<void> {
    const localHostApi = serverConnections.localHostApi();
    if (!localHostApi) return;
    const next: AppGlobalShortcuts = { toggle: combo };
    appShortcuts = next;
    try {
      const result = await localHostApi.setAppGlobalShortcuts($state.snapshot(next));
      const accel = comboToAccelerator(combo);
      const failed = !!accel && result.failed.includes(accel);
      appFailed = failed;
      if (failed) {
        toasts.show({
          message: "Shortcut unavailable. Choose another key or check desktop shortcut permissions.",
          variant: "error",
        });
      }
    } catch (error) {
      appFailed = true;
      toasts.error("Couldn't apply the shortcut", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function startAppCapture(): void {
    bindingCapture.start("app:toggle", (combo) => {
      void commitAppShortcut(combo);
      requestInputFocus();
    });
  }


  let selectedCategory = $state<string>(KEYBINDING_CATEGORIES[0].key);

  const railItems = $derived.by(() => {
    const overrides = settings.keybindings;
    const items = KEYBINDING_CATEGORIES.map(({ key, label, scopes }) => {
      const all = scopes.flatMap((scope) => bindingsForScope(scope));
      const matchCount = searchQuery
        ? all.filter(([id, def]) => matchesQuery(def, effectiveCombo(id, overrides), searchQuery)).length
        : all.length;
      return { key, label, total: all.length, matchCount };
    });
    if (shell.supportsNativeSettings) {
      items.push({ key: "system", label: "System", total: 1, matchCount: 1 });
    }
    return items;
  });

  const selectedSections = $derived.by(() => {
    if (selectedCategory === "system") return [];
    const category = KEYBINDING_CATEGORIES.find((c) => c.key === selectedCategory);
    if (!category) return [];

    if (category.scopes.length > 1) {
      return category.scopes
        .map((scope) => ({
          key: scope,
          label: scopeLabel(scope),
          rows: bindingsForScope(scope).map(([id, def]) => ({ id, def })),
        }))
        .filter((section) => section.rows.length > 0);
    }

    return groupsForScope(category.scopes[0]).map((g) => ({ key: g.group, label: g.group, rows: g.rows }));
  });

  const searchSections = $derived.by(() => {
    if (!searchQuery) return [];
    const overrides = settings.keybindings;
    return ALL_LISTED_SCOPES
      .map((scope) => ({
        key: scope,
        label: scopeLabel(scope),
        rows: bindingsForScope(scope)
          .map(([id, def]) => ({ id, def }))
          .filter(({ id, def }) => matchesQuery(def, effectiveCombo(id, overrides), searchQuery)),
      }))
      .filter((section) => section.rows.length > 0);
  });

  const hasSearchResults = $derived(searchSections.length > 0);
  const overrideCount = $derived(Object.keys(settings.keybindings).length);
  const changedNote = $derived(
    overrideCount === 0
      ? "All shortcuts match the defaults on this device."
      : `${overrideCount} shortcut${overrideCount === 1 ? "" : "s"} differ${overrideCount === 1 ? "s" : ""} from the defaults on this device.`,
  );

  $effect(() => () => bindingCapture.cancel());

  function selectCategory(key: string): void {
    bindingCapture.cancel();
    selectedCategory = key;
    requestInputFocus();
  }
</script>

{#snippet captureChip()}
  <button
    type="button"
    class="kb-record inline-flex items-center gap-2 rounded-[0.625rem] bg-[color-mix(in_oklch,var(--primary)_13%,transparent)] px-2.5 py-1 font-mono text-micro font-medium tracking-[0.04em] text-[color:color-mix(in_oklch,var(--primary)_82%,var(--foreground))] shadow-[shadow:0_0_0_0.03125rem_color-mix(in_oklch,var(--primary)_45%,transparent)]"
    onclick={cancelCapture}
  >
    {bindingCapture.pendingText}
    <span class="kb-caret h-[0.6875rem] w-px bg-(--solus-accent)"></span>
  </button>
{/snippet}

{#snippet ruledSection(label: string)}
  <div class="-mb-3 flex items-center gap-3 px-0.5">
    <h2 class="shrink-0 text-micro font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</h2>
    <span class="h-px flex-1 bg-(--hairline-strongest)" aria-hidden="true"></span>
  </div>
{/snippet}

{#snippet bindingRow(id: BindingId, def: BindingDef)}
  {@const combo = effectiveCombo(id, settings.keybindings)}
  {@const recording = bindingCapture.id === id}
  {@const conflict = conflicts.get(id)}
  {@const custom = isOverridden(id, settings.keybindings)}
  <div
    class="kb-row flex min-h-11 items-center justify-between gap-4 px-0.5 py-2 text-xs
 {recording ? 'bg-(--solus-accent)/8' : ''}"
  >
    <span class="min-w-0 truncate text-sm tracking-[-0.005em] text-(--solus-text-primary)">{def.label}</span>
    <div class="flex shrink-0 items-center gap-1.5">
      {#if recording}
        {@render captureChip()}
      {:else}
        {#if conflict}
          <span class="min-w-0 truncate text-[color:color-mix(in_oklch,var(--destructive)_62%,var(--foreground))]">conflicts with {conflict}</span>
        {/if}
        {#if custom}
          <span
            class="flex shrink-0 items-center text-[color:color-mix(in_oklch,var(--primary)_82%,var(--foreground))]"
            role="img"
            aria-label="Changed from default"
            title="Changed from default"
          >
            <PencilIcon size={12} />
          </span>
        {/if}
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-1 [transition:border-color_var(--duration-base)_var(--ease-premium),background_var(--duration-base)_var(--ease-premium)] hover:border-(--solus-container-border) hover:bg-(--solus-surface-hover)"
          aria-label={combo ? `Rebind ${def.label}` : `Assign a shortcut to ${def.label}`}
          onclick={() => startBindingCapture(id)}
        >
          {#if combo}
            {#each formatCombo(combo) as k}
              <Kbd variant="keycap">{k}</Kbd>
            {/each}
          {:else}
            <span class="px-0.5 text-muted-foreground">Unassigned</span>
          {/if}
        </button>
      {/if}
      <span class="flex size-6 shrink-0 items-center justify-center">
        {#if combo && !recording}
          <Button
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground hover:text-destructive pointer-coarse:tap-area"
            aria-label={`Remove the shortcut for ${def.label}`}
            title="Remove shortcut"
            onclick={() => removeBinding(id)}
          >
            <XIcon size={13} />
          </Button>
        {/if}
      </span>
      <span class="flex size-6 shrink-0 items-center justify-center">
        {#if custom && !recording && defaultCombo(KEYBINDINGS[id]) !== null}
          <Button
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground pointer-coarse:tap-area"
            aria-label={`Reset ${def.label} to default`}
            title="Reset to default"
            onclick={() => resetBinding(id)}
          >
            <ArrowCounterClockwiseIcon size={13} />
          </Button>
        {/if}
      </span>
    </div>
  </div>
{/snippet}

{#snippet appBindingRow()}
  {@const combo = appShortcuts.toggle}
  {@const recording = bindingCapture.id === "app:toggle"}
  {@const failed = appFailed}
  <div class="kb-row flex min-h-11 items-center justify-between gap-4 px-0.5 py-2 text-xs
 {recording ? 'bg-(--solus-accent)/8' : ''}">
    <span class="min-w-0 truncate text-sm tracking-[-0.005em] text-(--solus-text-primary)">{APP_SHORTCUT_LABEL}</span>
    <div class="flex shrink-0 items-center gap-1.5">
      {#if recording}
        {@render captureChip()}
      {:else}
        {#if failed}
          <span class="text-muted-foreground">Shortcut unavailable</span>
        {/if}
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-1 [transition:border-color_var(--duration-base)_var(--ease-premium),background_var(--duration-base)_var(--ease-premium)] hover:border-(--solus-container-border) hover:bg-(--solus-surface-hover)"
          aria-label={`Rebind ${APP_SHORTCUT_LABEL}`}
          onclick={startAppCapture}
        >
          {#each formatCombo(combo) as k}
            <Kbd variant="keycap">{k}</Kbd>
          {/each}
        </button>
      {/if}
    </div>
  </div>
{/snippet}

<div class="flex flex-col gap-1 text-xs">
  <div class="flex items-center gap-4 pb-3">
    <SearchField
      bind:value={shortcutQuery}
      placeholder="Search shortcuts"
      onkeydown={handleSearchKeydown}
      class="max-w-[22rem] basis-auto"
    />
    <Button variant="outline" class="ml-auto shrink-0 pointer-coarse:min-h-11" disabled={overrideCount === 0} onclick={resetAll}>Reset all</Button>
  </div>

  {#if !shell.supportsNativeSettings}
    <p class="flex flex-wrap items-center gap-1.5 pb-3 text-(--solus-text-tertiary)">
      Some <Kbd variant="keycap">{isMac ? "⌘" : "Ctrl"}</Kbd> combinations are reserved by your browser and can't be rebound to those keys.
    </p>
  {/if}

  <div class="flex items-start gap-5">
    <nav class="sticky top-16 @max-[48rem]/pane:top-0 flex w-[12rem] shrink-0 flex-col gap-0.5 self-stretch border-r border-border/60 pr-5" aria-label="Shortcut categories">
      {#each railItems as item (item.key)}
        {@const active = selectedCategory === item.key && !searchQuery}
        <button
          type="button"
          class="flex h-9 w-full cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-lg px-3 text-left outline-none [transition:color_0.15s_ease,background_0.15s_ease,opacity_0.15s_ease] focus-visible:shadow-[inset_0_0_0_0.0938rem_var(--solus-accent)]
 {active
 ? 'bg-[color-mix(in_oklch,var(--primary)_10%,transparent)] text-foreground'
 : searchQuery && item.matchCount === 0
 ? 'bg-transparent text-(--solus-text-secondary) opacity-40'
 : 'bg-transparent text-(--solus-text-secondary) [@media(hover:hover)]:hover:bg-(--solus-text-primary)/5 [@media(hover:hover)]:hover:text-(--solus-text-primary)'}"
          aria-current={active ? "true" : undefined}
          onclick={() => selectCategory(item.key)}
        >
          <span class="min-w-0 truncate text-sm tracking-[-0.005em]">{item.label}</span>
          <span class="shrink-0 font-mono text-micro tabular-nums {active ? 'text-(--solus-accent)' : 'text-(--solus-text-tertiary)'}">{searchQuery ? item.matchCount : item.total}</span>
        </button>
      {/each}

      <p class="px-3 pt-4 leading-relaxed text-(--solus-text-tertiary) text-pretty">
        {changedNote} Your other Solus clients keep their own.
      </p>
    </nav>

    <div class="flex min-w-0 flex-1 flex-col gap-6">
      {#if searchQuery}
        {#if !hasSearchResults}
          <div class="py-8 text-center text-workspace-chrome text-(--solus-text-tertiary)">No shortcuts match your search</div>
        {:else}
          {#each searchSections as section (section.key)}
            {@render ruledSection(section.label)}
            <SettingsSection>
              {#each section.rows as { id, def } (id)}
                {@render bindingRow(id, def)}
              {/each}
            </SettingsSection>
          {/each}
        {/if}
      {:else if selectedCategory === "system"}
        {@render ruledSection("System")}
        <div class="-mt-3 flex flex-col gap-2.5">
          <p class="px-0.5 text-(--solus-text-tertiary)">Global shortcuts that summon Solus from anywhere on your computer.</p>
          <SettingsSection>
            {@render appBindingRow()}
          </SettingsSection>
        </div>
      {:else}
        {#each selectedSections as section (section.key)}
          {@render ruledSection(section.label)}
          <SettingsSection>
            {#each section.rows as { id, def } (id)}
              {@render bindingRow(id, def)}
            {/each}
          </SettingsSection>
        {/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .kb-caret {
    animation: kb-caret-blink 1.1s step-end infinite;
  }

  @keyframes kb-caret-blink {
    50% { opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .kb-caret {
      animation: none;
    }
  }
</style>

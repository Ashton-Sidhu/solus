<script lang="ts">
  import Kbd from "../ui/Kbd.svelte";
  import { Button } from "../ui/button";
  import { SearchField } from "../ui/search-field";
  import { KEYBINDINGS, bindingsForScope, type BindingId } from "../../lib/keybindings/manifest";
  import { comboEquals, comboToAccelerator, defaultCombo, isMac } from "../../lib/keybindings/match";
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
  } from "../../lib/keybindings/editing";
  import { bindingCapture } from "../../lib/keybindings/capture.svelte";
  import type { BindingDef } from "../../lib/keybindings/types";
  import type { AppGlobalShortcuts, AppShortcutCombo } from "@solus/contracts/types";
  import { getSettingsContext, getClientShellContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { localHostStore } from "../../contexts/connections/local-host.store.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import SettingsSection from "./SettingsSection.svelte";
  import KeybindingRow from "./KeybindingRow.svelte";
  import { KeybindingEdits } from "./lib/keybinding-edits.svelte";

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
  const canSetAppShortcut = shell.supportsNativeSettings && !localHostStore.isAttached;

  const conflicts = $derived(conflictLabels(settings.keybindings));
  const edits = new KeybindingEdits({
    read: () => settings.keybindings,
    write: (overrides) => settings.setLayout("keybindings", overrides),
  });
  let editedInSearch = $state<{ rowId: string; query: string } | null>(null);

  function editBinding(id: BindingId, edit: () => void): void {
    editedInSearch = { rowId: id, query: searchQuery };
    edit();
  }

  function resetAll(): void {
    bindingCapture.cancel();
    const { isSaved, undo } = edits.resetAll();
    if (isSaved) toasts.undo("Shortcuts reset", undo);
    else toasts.error("Could not save the reset");
  }

  const DEFAULT_APP_SHORTCUTS: AppGlobalShortcuts = {
    toggle: CURRENT_KEYS.summonCombo,
  };

  let appShortcuts = $state<AppGlobalShortcuts>(DEFAULT_APP_SHORTCUTS);
  let appFailed = $state(false);

  const APP_SHORTCUT_LABEL = "Show / hide Solus";
  const APP_SHORTCUT_ROW = "app:toggle";

  $effect(() => {
    if (!canSetAppShortcut) return;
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
    if (!appFailed && comboEquals(appShortcuts.toggle, combo)) return;
    const next: AppGlobalShortcuts = { toggle: combo };
    edits.clear();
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
      } else {
        edits.show({ rowId: APP_SHORTCUT_ROW, isSaved: true });
      }
    } catch (error) {
      appFailed = true;
      toasts.error("Couldn't apply the shortcut", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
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
    if (canSetAppShortcut) {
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
          .filter(({ id, def }) =>
            matchesQuery(def, effectiveCombo(id, overrides), searchQuery)
            || (editedInSearch?.rowId === id && editedInSearch.query === searchQuery)),
      }))
      .filter((section) => section.rows.length > 0);
  });

  const hasSearchResults = $derived(searchSections.length > 0);
  const overrideCount = $derived(Object.keys(settings.keybindings).length);

  $effect(() => () => {
    bindingCapture.cancel();
    edits.clear();
  });

  function selectCategory(key: string): void {
    bindingCapture.cancel();
    edits.clear();
    selectedCategory = key;
  }
</script>

{#snippet ruledSection(label: string)}
  <div class="-mb-3 flex items-center gap-3 px-0.5">
    <h2 class="shrink-0 text-micro font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</h2>
    <span class="h-px flex-1 bg-(--hairline-strongest)" aria-hidden="true"></span>
  </div>
{/snippet}

{#snippet bindingRow(id: BindingId, def: BindingDef)}
  <KeybindingRow
    rowId={id}
    label={def.label}
    combo={effectiveCombo(id, settings.keybindings)}
    notice={edits.noticeFor(id)}
    conflictLabel={conflicts.get(id)}
    resetCombo={defaultCombo(KEYBINDINGS[id])}
    onAssign={(combo) => editBinding(id, () => edits.assign(id, combo))}
    onRemove={() => editBinding(id, () => edits.remove(id))}
    onReset={isOverridden(id, settings.keybindings) ? () => editBinding(id, () => edits.reset(id)) : undefined}
  />
{/snippet}

<div class="flex flex-col gap-1 text-xs">
  <span class="sr-only" role="status">{edits.notice ? (edits.notice.isSaved ? "Shortcut saved" : "Shortcut not saved") : ""}</span>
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
      Your browser keeps some <Kbd variant="keycap">{isMac ? "⌘" : "Ctrl"}</Kbd> shortcuts for itself.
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

      {#if overrideCount > 0}
        <p class="px-3 pt-4 text-(--solus-text-tertiary)">{overrideCount} changed</p>
      {/if}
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
          <p class="px-0.5 text-(--solus-text-tertiary)">Works from any app on this computer.</p>
          <SettingsSection>
            <KeybindingRow
              rowId={APP_SHORTCUT_ROW}
              label={APP_SHORTCUT_LABEL}
              combo={appShortcuts.toggle}
              notice={edits.noticeFor(APP_SHORTCUT_ROW)}
              isUnavailable={appFailed}
              onAssign={(combo) => void commitAppShortcut(combo)}
            />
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

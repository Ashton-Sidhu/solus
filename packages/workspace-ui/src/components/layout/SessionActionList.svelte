<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Search as SearchIcon } from "@lucide/svelte";
  import Kbd from "../ui/Kbd.svelte";
  import { filterSessionActions, type SessionAction } from "./lib/session-actions";

  let {
    actions,
    onClose,
  }: {
    actions: readonly SessionAction[];
    onClose: (restoreFocus: boolean) => void;
  } = $props();

  let query = $state("");
  let activeIndex = $state(0);
  let rootEl: HTMLDivElement | null = $state(null);
  let inputEl: HTMLInputElement | null = $state(null);
  const listId = $props.id();

  const matches = $derived(filterSessionActions(actions, query));
  const activeAction = $derived(matches[activeIndex] ?? null);

  onMount(() => inputEl?.focus());

  function optionId(action: SessionAction) {
    return `${listId}-${action.id}`;
  }

  function run(action: SessionAction | null) {
    if (!action || action.disabledReason) return;
    onClose(true);
    action.run();
  }

  async function moveActive(step: 1 | -1) {
    if (matches.length === 0) return;
    activeIndex = (activeIndex + step + matches.length) % matches.length;
    await tick();
    if (activeAction) document.getElementById(optionId(activeAction))?.scrollIntoView({ block: "nearest" });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      void moveActive(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      void moveActive(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(activeAction);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  }

  function handleFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    if (next instanceof Node && rootEl?.contains(next)) return;
    onClose(false);
  }
</script>

<div
  bind:this={rootEl}
  role="dialog"
  aria-label="Session actions"
  class="mx-auto flex w-full max-w-[34rem] origin-bottom flex-col overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-(--solus-popover-bg) text-workspace-chrome shadow-[shadow:var(--solus-popover-shadow),0_1.25rem_2.5rem_-1rem_rgba(0,0,0,0.22)] [.dark_&]:shadow-[shadow:var(--solus-popover-shadow),0_1.25rem_2.5rem_-1rem_rgba(0,0,0,0.5)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-98 motion-safe:slide-in-from-bottom-1 motion-safe:duration-150"
  onfocusout={handleFocusOut}
>
  <div class="flex h-11 shrink-0 items-center gap-2.5 border-b border-(--solus-menu-hairline) px-3.5">
    <SearchIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" />
    <input
      bind:this={inputEl}
      bind:value={query}
      oninput={() => (activeIndex = 0)}
      onkeydown={handleKeydown}
      placeholder="Search session actions"
      aria-label="Filter session actions"
      role="combobox"
      aria-expanded="true"
      aria-controls={listId}
      aria-activedescendant={activeAction ? optionId(activeAction) : undefined}
      autocomplete="off"
      spellcheck="false"
      class="min-w-0 flex-1 bg-transparent text-(--solus-text-primary) caret-(--solus-accent) outline-none placeholder:text-(--solus-text-tertiary)"
    />
    <Kbd variant="keycap">esc</Kbd>
  </div>
  <ul
    id={listId}
    role="listbox"
    aria-label="Session actions"
    class="m-0 grid max-h-[min(20rem,45vh)] list-none gap-px overflow-y-auto overscroll-contain p-1.5"
  >
    {#each matches as action, i (action.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id={optionId(action)}
        role="option"
        aria-selected={i === activeIndex}
        aria-disabled={action.disabledReason ? true : undefined}
        class="group/action flex min-h-9 cursor-pointer items-center gap-3 rounded-lg px-2 text-(--solus-text-secondary) aria-selected:bg-(--solus-surface-hover) aria-selected:text-(--solus-text-primary) aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
        onpointermove={() => (activeIndex = i)}
        onpointerdown={(event) => event.preventDefault()}
        onclick={() => run(action)}
      >
        <span
          class="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-(--solus-surface-hover) text-(--solus-text-tertiary) group-aria-selected/action:bg-(--solus-popover-bg) group-aria-selected/action:text-(--solus-text-secondary)"
        >
          <action.icon size={14} />
        </span>
        <span class="min-w-0 flex-1 truncate">{action.label}</span>
        {#if action.disabledReason}
          <span class="min-w-0 max-w-[45%] truncate text-chrome-dense text-(--solus-text-tertiary)">{action.disabledReason}</span>
        {/if}
        {#if action.shortcut}
          <Kbd variant="keycap">{action.shortcut}</Kbd>
        {/if}
      </li>
    {:else}
      <li class="flex min-h-16 items-center justify-center text-(--solus-text-tertiary)">No matching action</li>
    {/each}
  </ul>
  <div
    class="flex h-8 shrink-0 items-center gap-4 border-t border-(--solus-menu-hairline) px-3.5 text-chrome-shelf text-(--solus-text-tertiary) pointer-coarse:hidden"
    aria-hidden="true"
  >
    <span class="inline-flex items-center gap-1.5"><Kbd variant="keycap">↑</Kbd><Kbd variant="keycap">↓</Kbd>Move</span>
    <span class="inline-flex items-center gap-1.5"><Kbd variant="keycap">↵</Kbd>Run</span>
  </div>
</div>

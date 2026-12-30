<script lang="ts">
  import type { Snippet } from "svelte";
  import ManagedSettingNote from "./policy/ManagedSettingNote.svelte";
  import type { ManagedSettingNote as ManagedNote } from "./policy/lib/managed-setting-note";

  interface Props {
    label: string;
    description?: string;
    icon?: Snippet;
    visible?: boolean;
    labelExtra?: Snippet;
    control?: Snippet;
    body?: Snippet;
    bodyVisible?: boolean;
    comingSoon?: boolean;
    disabled?: boolean;
    managed?: ManagedNote;
    testId?: string;
  }

  let {
    label,
    description,
    icon,
    visible = true,
    labelExtra,
    control,
    body,
    bodyVisible = true,
    comingSoon = false,
    disabled = false,
    managed,
    testId,
  }: Props = $props();
  const isLocked = $derived(managed?.lockedEverywhere === true);
  const isInert = $derived(comingSoon || disabled || isLocked);
  const fade = $derived(isInert ? "opacity-55" : "");
</script>

{#if visible}
  <div
    data-testid={testId}
    class="px-4 py-3.5 group-data-settings-sheet/sheet:px-0"
  >
    <div
      class="flex flex-col gap-3 {control
        ? '@min-[30rem]/pane:grid @min-[30rem]/pane:grid-cols-[minmax(0,1fr)_auto] @min-[30rem]/pane:items-center @min-[30rem]/pane:gap-8'
        : ''}"
    >
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex min-h-5 items-center gap-1.5 {fade}">
          {#if icon}
            <span class="mr-0.5 flex size-4 shrink-0 items-center justify-center">{@render icon()}</span>
          {/if}
          <h3 class="text-sm font-medium tracking-[-0.005em] text-foreground">
            {label}{@render labelExtra?.()}
          </h3>
          {#if comingSoon}
            <span
              class="shrink-0 whitespace-nowrap rounded-full border border-border px-1.5 py-px text-[11px] leading-[1.5] font-medium uppercase tracking-[0.04em] text-muted-foreground"
            >
              Coming soon
            </span>
          {/if}
        </div>
        {#if description}
          <p class="text-pretty text-[13px] leading-[1.45] text-(--solus-text-secondary) {fade}">
            {description}
          </p>
        {/if}
        {#if managed}
          <ManagedSettingNote note={managed} />
        {/if}
      </div>
      {#if control}
        <div
          class="settings-controls flex w-full shrink-0 items-center gap-2 @min-[30rem]/pane:w-auto @min-[30rem]/pane:justify-end @min-[30rem]/pane:[&_[data-slot=select-trigger]]:min-w-24 {fade}"
          inert={isInert}
          aria-disabled={disabled || isLocked || undefined}
        >
          {@render control()}
        </div>
      {/if}
    </div>
    {#if body && bodyVisible}
      <div class="mt-3 {fade}" inert={isLocked}>{@render body()}</div>
    {/if}
  </div>
{/if}

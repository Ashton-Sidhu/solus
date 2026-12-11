<script lang="ts">
  import { Check as CheckIcon, RotateCcw as ResetIcon, X as XIcon } from "@lucide/svelte";
  import Kbd from "../ui/Kbd.svelte";
  import { Button } from "../ui/button";
  import type { KeyCombo } from "../../lib/keybindings/types";
  import { formatCombo, formatComboText } from "../../lib/keybindings/match";
  import { bindingCapture } from "../../lib/keybindings/capture.svelte";
  import type { KeybindingNotice } from "./lib/keybinding-edits.svelte";

  interface Props {
    rowId: string;
    label: string;
    combo: KeyCombo | null;
    notice: KeybindingNotice | null;
    conflictLabel?: string;
    isUnavailable?: boolean;
    resetCombo?: KeyCombo | null;
    onAssign: (combo: KeyCombo) => void;
    onRemove?: () => void;
    onReset?: () => void;
  }

  let {
    rowId,
    label,
    combo,
    notice,
    conflictLabel,
    isUnavailable = false,
    resetCombo = null,
    onAssign,
    onRemove,
    onReset,
  }: Props = $props();

  let field = $state<HTMLButtonElement | null>(null);
  const isRecording = $derived(bindingCapture.id === rowId);
  const isSaved = $derived(notice?.isSaved === true);
  const problem = $derived(
    notice?.isSaved === false
      ? "Not saved"
      : isUnavailable
        ? "Unavailable"
        : conflictLabel
          ? `Used by ${conflictLabel}`
          : null,
  );
  const removeWhileRecording = $derived(combo ? onRemove : undefined);
  const resetName = $derived(`Reset to ${resetCombo ? formatComboText(resetCombo) : "no shortcut"}`);

  function toggleRecording(): void {
    field?.focus();
    if (isRecording) bindingCapture.cancel();
    else bindingCapture.start(rowId, { commit: onAssign, remove: removeWhileRecording });
  }

  function cancelOnBlur(): void {
    if (isRecording) bindingCapture.cancel();
  }

  function runFromField(action: () => void): void {
    field?.focus();
    bindingCapture.cancel();
    action();
  }
</script>

<div
  class="grid min-h-13 grid-cols-[minmax(8rem,1fr)_minmax(0,auto)_14rem] items-center gap-x-3 px-0.5 py-2 text-chrome-dense @max-[40rem]/section:grid-cols-[minmax(0,1fr)_14rem]"
>
  <span class="min-w-0 truncate text-sm tracking-[-0.005em] text-(--solus-text-primary)" title={label}>{label}</span>

  <span
    class="min-w-0 truncate text-right text-[color:color-mix(in_oklch,var(--warning)_55%,var(--foreground))] @max-[40rem]/section:order-last @max-[40rem]/section:col-span-2"
    title={problem}
  >{isRecording ? "" : problem}</span>

  <div class="flex items-center gap-1.5">
    <span class="flex size-6 shrink-0 items-center justify-center">
      {#if onReset && !isRecording}
        <Button
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground pointer-coarse:tap-area"
          aria-label={`${label}: ${resetName}`}
          title={resetName}
          onclick={() => runFromField(onReset)}
        >
          <ResetIcon size={13} />
        </Button>
      {/if}
    </span>
    <div class="relative min-w-0 flex-1">
      <button
        bind:this={field}
        type="button"
        class="flex h-8 w-full items-center gap-1 rounded-lg border px-2 text-left outline-none transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none focus-visible:ring-3 pointer-coarse:h-11 {isSaved && !problem ? 'focus-visible:ring-(--solus-status-complete)/25' : 'focus-visible:ring-ring/50'}
 {isRecording
 ? 'border-(--solus-accent) bg-(--solus-form-input-bg) ring-3 ring-(--solus-accent-soft)'
 : problem
 ? 'border-[color-mix(in_oklch,var(--warning)_70%,var(--foreground))] bg-(--solus-form-input-bg)'
 : isSaved
 ? 'border-(--solus-status-complete) bg-(--solus-status-complete-bg)'
 : combo
 ? 'border-(--hairline-strong) focus-visible:border-ring bg-(--solus-form-input-bg) hover:border-border hover:bg-(--wash-2)'
 : 'border-dashed border-border focus-visible:border-ring bg-transparent hover:bg-(--wash-2)'}"
        aria-label={isRecording
          ? `Press the new keys for ${label}`
          : combo
            ? `Change the shortcut for ${label}, now ${formatComboText(combo)}`
            : `Add a shortcut for ${label}`}
        onclick={toggleRecording}
        onblur={cancelOnBlur}
      >
        {#if isRecording}
          {#each bindingCapture.heldKeys as key (key)}
            <Kbd variant="keycap" size="md">{key}</Kbd>
          {:else}
            <span class="text-(--solus-text-secondary)">Press keys</span>
          {/each}
        {:else}
          {#if combo}
            {#each formatCombo(combo) as key (key)}
              <Kbd variant="keycap" size="md">{key}</Kbd>
            {/each}
          {:else if !isSaved}
            <span class="text-muted-foreground">Add</span>
          {/if}
          {#if isSaved}
            <span class="ml-auto flex shrink-0 items-center gap-1 font-medium text-(--solus-diff-added-text)">
              <CheckIcon size={14} aria-hidden="true" />Saved
            </span>
          {/if}
        {/if}
      </button>
      {#if isRecording && removeWhileRecording}
        <Button
          variant="ghost"
          size="icon-xs"
          class="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground active:not-aria-[haspopup]:-translate-y-1/2 pointer-coarse:tap-area"
          aria-label={`Remove the shortcut for ${label}`}
          title="Remove"
          onmousedown={(event: MouseEvent) => event.preventDefault()}
          onclick={() => runFromField(removeWhileRecording)}
        >
          <XIcon size={13} />
        </Button>
      {/if}
    </div>
  </div>
</div>

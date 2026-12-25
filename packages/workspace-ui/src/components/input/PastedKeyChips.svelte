<script lang="ts">
  import { KeyRound as KeyRoundIcon, LoaderCircle as LoaderCircleIcon, X as XIcon } from "@lucide/svelte";
  import { PASTED_SECRET_NAME } from "@solus/contracts/pasted-secrets";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as Popover from "../ui/popover";
  import { maskedPastedKey, pastedKeys } from "./lib/pasted-keys.svelte";

  interface Props {
    ownerId: string;
    onSecure: () => void;
    onPasteAsText: (keyId: number) => void;
    onDone: () => void;
  }

  let { ownerId, onSecure, onPasteAsText, onDone }: Props = $props();

  const keys = $derived(pastedKeys.keysFor(ownerId));
  const duplicates = $derived(pastedKeys.duplicateNames(ownerId));
  const isSecuring = $derived(pastedKeys.isSecuring(ownerId));
  let openKeyId = $state<number | null>(null);
  let isValueShown = $state(false);
  let confirmsPaste = $state(false);
  let nameDraft = $state("");
  const isNameValid = $derived(PASTED_SECRET_NAME.test(nameDraft));
</script>

<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pasted keys">
  {#each keys as key (key.id)}
    <div
      class="flex h-[1.875rem] max-w-full min-w-0 items-center gap-1.5 rounded-lg border-[0.5px] pr-1.5 pl-2 text-workspace-chrome text-(--solus-text-secondary) {duplicates.has(key.name) ? 'border-(--destructive)' : 'border-(--solus-container-border)'} bg-(--solus-input-pill-bg)"
    >
      <Popover.Root
        open={openKeyId === key.id}
        onOpenChange={(open) => {
          openKeyId = open ? key.id : null;
          isValueShown = false;
          confirmsPaste = false;
          nameDraft = key.name;
          if (!open) onDone();
        }}
      >
        <Popover.Trigger>
          {#snippet child({ props })}
            <button
              {...props}
              type="button"
              aria-label="Review pasted key {key.name}{duplicates.has(key.name) ? ', the name is used twice' : ''}"
              class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md focus-visible:ring-1 focus-visible:ring-(--solus-accent) focus-visible:outline-none"
            >
              <KeyRoundIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
              <span class="max-w-[14rem] min-w-0 truncate font-mono">{key.name}</span>
            </button>
          {/snippet}
        </Popover.Trigger>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          role="dialog"
          aria-label="Pasted key {key.name}"
          class="flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2.5 rounded-2xl border-[0.0313rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-3.5 text-(--solus-text-secondary) shadow-[shadow:var(--solus-popover-shadow)] ring-0"
        >
          <label class="flex flex-col gap-1 text-xs text-(--solus-text-tertiary)">
            Name
            <Input
              value={nameDraft}
              aria-invalid={!isNameValid || duplicates.has(key.name)}
              class="font-mono text-sm"
              oninput={(event) => {
                nameDraft = event.currentTarget.value;
                if (isNameValid) pastedKeys.rename(ownerId, key.id, nameDraft);
              }}
            />
          </label>
          {#if !isNameValid}
            <p role="alert" class="text-xs text-(--destructive)">Use letters, digits, and underscores. Do not start with a digit.</p>
          {:else if duplicates.has(key.name)}
            <p role="alert" class="text-xs text-(--destructive)">Another pasted key has this name. Rename one of them.</p>
          {/if}
          <div class="flex items-center gap-2">
            <code class="min-w-0 flex-1 font-mono text-xs wrap-anywhere text-(--solus-text-primary) select-text">
              {isValueShown ? key.value : maskedPastedKey(key.value)}
            </code>
            <Button size="xs" variant="ghost" onclick={() => (isValueShown = !isValueShown)}>{isValueShown ? "Hide" : "Show"}</Button>
          </div>
          <p class="text-xs text-(--solus-text-tertiary)">
            Secure saves the key in a private file on the host. The message gets its name and file path, and the agent's commands can read it for 24 hours.
          </p>
          <div class="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onclick={() => {
                pastedKeys.remove(ownerId, key.id);
                openKeyId = null;
                onDone();
              }}
            >Remove</Button>
            <span class="flex-1"></span>
            {#if confirmsPaste}
              <Button size="sm" variant="destructive" onclick={() => { openKeyId = null; onPasteAsText(key.id); }}>Put the key in the message</Button>
            {:else}
              <Button size="sm" variant="outline" onclick={() => (confirmsPaste = true)}>Paste as is</Button>
            {/if}
          </div>
        </Popover.Content>
      </Popover.Root>
      <button
        type="button"
        onclick={() => {
          pastedKeys.remove(ownerId, key.id);
          onDone();
        }}
        aria-label="Remove pasted key {key.name}"
        class="flex size-4 shrink-0 items-center justify-center rounded text-(--solus-text-tertiary) opacity-60 transition-[background-color,color,opacity,scale] duration-[var(--duration-quick)] hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) hover:opacity-100 focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-primary) focus-visible:opacity-100 focus-visible:outline-none active:scale-[0.96] pointer-coarse:tap-area"
      >
        <XIcon size={11} />
      </button>
    </div>
  {/each}
  <Button size="sm" variant="secondary" disabled={isSecuring || duplicates.size > 0} aria-busy={isSecuring} onclick={onSecure}>
    {#if isSecuring}<LoaderCircleIcon size={14} class="motion-safe:animate-spin" />{/if}
    {keys.length === 1 ? "Secure key" : "Secure all"}
  </Button>
</div>

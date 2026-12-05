<script lang="ts">
  import { tick } from "svelte";
  import { Link2 as LinkIcon, LoaderCircle as LoaderIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import StatusCard from "../conversation/StatusCard.svelte";
  import { addWslDistroStore as store } from "./add-wsl-distro.store.svelte";

  let { onclose }: { onclose: () => void } = $props();

  let closeButton = $state<HTMLElement | null>(null);
  let doneButton = $state<HTMLElement | null>(null);
  let retryButton = $state<HTMLElement | null>(null);

  $effect(() => {
    const next = store.phase === "done" ? doneButton : store.phase === "failed" ? retryButton : closeButton;
    void tick().then(() => next?.focus());
  });
</script>

<div class="flex flex-col gap-4">
  {#if store.statusCard}
    <StatusCard card={store.statusCard} keepsStepsOpen />
  {/if}

  {#if store.phase === "done" && store.error}
    <p class="cursor-text select-text text-pretty text-chrome-dense text-destructive" role="alert">{store.error}</p>
  {/if}

  <div class="flex items-center justify-end gap-2">
    {#if store.phase === "running"}
      <span class="mr-auto text-chrome-dense text-(--solus-text-tertiary)">You can close this; the add goes on.</span>
      <Button bind:ref={closeButton} variant="ghost" onclick={() => onclose()}>Close</Button>
      <Button disabled>
        <LoaderIcon size={14} class="animate-spin motion-reduce:animate-none" />
        Adding…
      </Button>
    {:else if store.phase === "failed"}
      <Button variant="ghost" onclick={() => onclose()}>Cancel</Button>
      <Button bind:ref={retryButton} onclick={() => store.retry()}>Try again</Button>
    {:else}
      <Button bind:ref={doneButton} onclick={() => onclose()}>Done</Button>
    {/if}
  </div>
</div>

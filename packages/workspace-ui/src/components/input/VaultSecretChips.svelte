<script lang="ts">
  import { LockKeyhole as LockIcon, X as XIcon } from "@lucide/svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { vaultSecrets } from "./lib/vault-secrets.svelte";

  interface Props {
    ownerId: string;
    onDone: () => void;
  }

  let { ownerId, onDone }: Props = $props();

  const secrets = $derived(vaultSecrets.secretsFor(ownerId));
</script>

<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Attached secrets">
  {#each secrets as secret (secret.id)}
    <div
      role="note"
      aria-label="Secret {secret.name} from {secret.source}"
      class="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-[color-mix(in_oklch,var(--solus-success)_9%,transparent)] pr-1 pl-2 text-workspace-chrome"
    >
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props })}
            <span {...props} class="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <LockIcon size={13} class="shrink-0 text-(--solus-success)" aria-hidden="true" />
              <span class="max-w-[16rem] min-w-0 truncate font-mono text-(--solus-text-primary)">{secret.name}</span>
            </span>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value="From {secret.source}. The agent gets a private file path, never the value." />
      </TooltipUI.Root>
      <button
        type="button"
        onclick={() => {
          vaultSecrets.remove(ownerId, secret.id);
          onDone();
        }}
        aria-label="Remove secret {secret.name}"
        class="flex size-5 shrink-0 items-center justify-center rounded text-(--solus-text-tertiary) transition-[background-color,color,scale] duration-[var(--duration-quick)] hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-primary) focus-visible:outline-none active:scale-[0.96] pointer-coarse:tap-area"
      >
        <XIcon size={12} />
      </button>
    </div>
  {/each}
</div>

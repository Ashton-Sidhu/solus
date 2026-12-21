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
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props })}
          <div
            {...props}
            role="note"
            aria-label="Secret {secret.name} from {secret.source}"
            class="flex h-[1.875rem] max-w-full min-w-0 items-center gap-1.5 rounded-lg border-[0.5px] border-(--solus-container-border) bg-(--solus-input-pill-bg) pr-1.5 pl-2 text-workspace-chrome text-(--solus-text-secondary)"
          >
            <LockIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
            <span class="max-w-[14rem] min-w-0 truncate font-mono">{secret.name}</span>
            <span class="max-w-[10rem] min-w-0 truncate text-xs text-(--solus-text-tertiary)">{secret.source}</span>
            <button
              type="button"
              onclick={() => {
                vaultSecrets.remove(ownerId, secret.id);
                onDone();
              }}
              aria-label="Remove secret {secret.name}"
              class="flex size-4 shrink-0 items-center justify-center rounded text-(--solus-text-tertiary) opacity-60 transition-[background-color,color,opacity,scale] duration-[var(--duration-quick)] hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) hover:opacity-100 focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-primary) focus-visible:opacity-100 focus-visible:outline-none active:scale-[0.96] pointer-coarse:tap-area"
            >
              <XIcon size={11} />
            </button>
          </div>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value="Sent as the name and a private file path. The value stays on the host." />
    </TooltipUI.Root>
  {/each}
</div>

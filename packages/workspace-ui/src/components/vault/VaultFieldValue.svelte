<script lang="ts">
  /** One field of an open item: its name, and its value on request. A revealed
   *  value lives only here, and only for 30 seconds or until the row closes.
   *  Copy reads the value from the host when it is not shown. */
  import { onDestroy } from "svelte";
  import { Eye, EyeOff } from "@lucide/svelte";
  import { errorText, vaultStore } from "../../contexts/vault/vault.store.svelte";
  import { Button } from "../ui/button";
  import CopyButton from "../ui/CopyButton.svelte";

  interface Props {
    serverId: string;
    itemId: string;
    field: string;
  }

  let { serverId, itemId, field }: Props = $props();

  const SHOWN_FOR_MS = 30_000;
  let value = $state<string | null>(null);
  let error = $state<string | null>(null);
  let isRevealing = $state(false);
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  function hide() {
    clearTimeout(hideTimer);
    value = null;
  }
  onDestroy(hide);

  async function toggle() {
    if (value !== null) {
      hide();
      return;
    }
    if (isRevealing) return;
    isRevealing = true;
    error = null;
    try {
      value = await vaultStore.reveal(serverId, itemId, field);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, SHOWN_FOR_MS);
    } catch (cause) {
      error = errorText(cause);
    } finally {
      isRevealing = false;
    }
  }

  function copyText(): string | Promise<string> {
    return value ?? vaultStore.reveal(serverId, itemId, field);
  }
</script>

<div class="flex min-w-0 flex-col gap-1 py-1.5">
  <div class="flex min-w-0 items-center gap-2">
    <span class="w-32 shrink-0 truncate text-muted-foreground" title={field}>{field}</span>
    <span class="min-w-0 flex-1 truncate font-mono text-xs {value === null ? 'text-muted-foreground' : 'text-foreground select-all'}">
      {value ?? "••••••••"}
    </span>
    <Button
      variant="ghost"
      size="icon-sm"
      class="shrink-0 text-muted-foreground pointer-coarse:tap-area"
      aria-label={value === null ? `Show ${field}` : `Hide ${field}`}
      aria-pressed={value !== null}
      disabled={isRevealing}
      onclick={toggle}
    >
      {#if value === null}<Eye size={14} />{:else}<EyeOff size={14} />{/if}
    </Button>
    <CopyButton getText={copyText} iconOnly refocusInput={false} title="Copy {field}" onError={(cause) => (error = cause.message)} />
  </div>
  {#if error}
    <p role="alert" class="text-pretty text-xs text-destructive">{error}</p>
  {/if}
</div>

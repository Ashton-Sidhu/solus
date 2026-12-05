<script lang="ts">
  import type { Snippet } from "svelte";
  import { CircleCheck as CircleCheckIcon, ExternalLink as ExternalLinkIcon } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import SettingsRow from "../settings/SettingsRow.svelte";
  import { Button } from "../ui/button";
  import { accountConnectionAction, accountConnectionDescription, type AccountConnectionStatus } from "./lib/cloud-connections";

  interface Props {
    url: string;
    label: string;
    status: AccountConnectionStatus | null;
    purpose?: string;
    icon?: Snippet;
    testId?: string;
  }

  let { url, label, status, purpose, icon, testId }: Props = $props();
  const action = $derived(accountConnectionAction(status));
</script>

<SettingsRow {label} {icon} description={accountConnectionDescription(status, purpose)} {testId}>
  {#snippet labelExtra()}
    {#if status?.kind === "connected"}
      <CircleCheckIcon
        size={13}
        role="img"
        aria-label="Connected in your Solus account"
        class="ml-1.5 inline-block shrink-0 align-[-0.15em] text-(--solus-status-complete)"
      />
    {/if}
  {/snippet}
  {#snippet control()}
    <Button
      variant="outline"
      size="sm"
      class="pointer-coarse:min-h-11"
      aria-label="{action} {label} on your Solus account"
      onclick={() => void localApi.openExternal(url)}
    >
      {action}
      <ExternalLinkIcon size={14} />
    </Button>
  {/snippet}
</SettingsRow>

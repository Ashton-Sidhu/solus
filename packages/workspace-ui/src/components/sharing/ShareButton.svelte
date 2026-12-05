<script lang="ts">
  import { untrack } from "svelte";
  import { Share as ShareIcon } from "@lucide/svelte";
  import type { ShareResource } from "@solus/contracts/sharing";
  import { accountStore, sharesStore } from "../../contexts";
  import { shareSummary } from "./lib/share-rows";

  interface Props {
    serverId: string | null | undefined;
    resource: ShareResource | null;
    title: string;
    class?: string;
    labelled?: boolean;
  }
  let { serverId, resource, title, class: className = "", labelled = false }: Props = $props();

  $effect(() => {
    if (!serverId || !resource) return;
    const targetServerId = serverId;
    const targetResource = { kind: resource.kind, id: resource.id };
    untrack(() => { void sharesStore.load(targetServerId, targetResource); });
  });

  const list = $derived(serverId && resource ? sharesStore.listFor(serverId, resource) : undefined);
  const summary = $derived(shareSummary(list));
  const shared = $derived(summary.scope !== null && summary.scope.kind !== "private");
  const canShare = $derived(!!serverId && !!resource && sharesStore.canShareFrom(serverId, resource.kind));
  const needsSignIn = $derived(resource?.kind === "work" && !canShare && !accountStore.isSignedIn);
  const label = $derived(needsSignIn ? "Sign in to share" : summary.label);
</script>

{#if serverId && resource && (canShare || needsSignIn)}
  <button
    type="button"
    class="{className} disabled:cursor-not-allowed disabled:opacity-45"
    data-testid="share-button"
    data-shared={shared ? "true" : undefined}
    disabled={needsSignIn}
    title={label}
    aria-label={label}
    onclick={() => sharesStore.open({ serverId, resource, title })}
  >
    <ShareIcon size={14} />
    {#if labelled}<span>Share</span>{/if}
  </button>
{/if}

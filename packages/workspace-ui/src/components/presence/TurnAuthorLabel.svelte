<script lang="ts">
  import type { User } from "@solus/contracts/user";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import UserChip from "../users/UserChip.svelte";
  import { promptWriter } from "./lib/actor-name";

  interface Props {
    author: User | undefined;
    suggestedBy?: User | undefined;
    serverId: string | null | undefined;
  }
  let { author, suggestedBy, serverId }: Props = $props();

  const self = $derived(serverId ? presenceStore.currentUserId(serverId) : null);
  const writer = $derived(promptWriter({ author, suggestedBy }, self));
</script>

{#if writer}
  <span class="mb-[0.1875rem] flex min-w-0 items-baseline gap-1.5 text-xs" data-testid="turn-author">
    <UserChip user={writer} />
  </span>
{/if}

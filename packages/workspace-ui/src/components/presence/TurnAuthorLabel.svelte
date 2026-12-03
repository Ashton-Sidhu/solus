<script lang="ts">
  import type { User } from "@solus/contracts/user";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import UserChip from "../users/UserChip.svelte";
  import { promptWriter } from "./lib/actor-name";

  /**
   * The name over a prompt somebody else wrote. The reader's own prompts stay
   * unlabelled, as they always were: a name on every bubble would make a
   * one-person session read as a meeting. Absent when the host stamped no
   * author (its own automations, a reloaded history). A sent suggestion names
   * the person who wrote it, not the person who sent it.
   */
  interface Props {
    author: User | undefined;
    /** The person whose suggestion this prompt is; `author` sent it. */
    suggestedBy?: User | undefined;
    serverId: string | null | undefined;
  }
  let { author, suggestedBy, serverId }: Props = $props();

  const self = $derived(serverId ? presenceStore.currentUserId(serverId) : null);
  // Unknown self (the host has not said yet, or an older host) shows no name:
  // a wrong name on the reader's own prompt is worse than a missing one.
  const writer = $derived(promptWriter({ author, suggestedBy }, self));
</script>

{#if writer}
  <span class="mb-[0.1875rem] flex min-w-0 items-baseline gap-1.5 text-xs" data-testid="turn-author">
    <UserChip user={writer} />
  </span>
{/if}

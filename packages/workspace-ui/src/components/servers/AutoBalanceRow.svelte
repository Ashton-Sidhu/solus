<script lang="ts">
  import { Check as CheckIcon, Scale as AutoBalanceIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { draftBalanceCandidates } from "../../contexts/workspace/draft-balancer";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import * as Command from "../ui/command";

  interface Props {
    draft: SessionDraft;
    onChoose: () => void;
  }

  let { draft, onChoose }: Props = $props();

  const workspace = getWorkspaceContext();
  const canBalance = $derived(draftBalanceCandidates(workspace.settings, draft.run).length >= 2);

  function choose() {
    onChoose();
    workspace.drafts.balance(draft, (balancer) => balancer.check(draft));
  }
</script>

{#if canBalance}
  <Command.Item value="auto-balance" onSelect={choose}>
    <AutoBalanceIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
    <span class="min-w-0 flex-1 truncate">{draft.balance === "unavailable" ? "Auto balance unavailable" : "Auto balance"}</span>
    {#if draft.balance === "chosen"}
      <CheckIcon size={14} class="shrink-0 text-(--solus-accent)" />
    {/if}
  </Command.Item>
{/if}

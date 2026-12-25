<script lang="ts">
  import type { Snippet } from "svelte";
  import type { PromptSender } from "@solus/contracts/types";
  import { getSurfaceContext } from "../../contexts";

  interface Props {
    sender: PromptSender;
    serverId?: string;
    class?: string;
    children: Snippet;
  }
  let { sender, serverId, class: className = "", children }: Props = $props();

  const session = getSurfaceContext().workspace;

  async function open(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    if (!session || sender.kind === "service") return;
    if (sender.kind === "automation") {
      session.openAutomations(sender.automationId);
      return;
    }
    const hostId = sender.hostId ?? serverId;
    const opened = hostId ? await session.revealSession(sender.sessionId, hostId).catch(() => null) : null;
    if (!opened) session.notifySessionUnavailable(sender.provider);
  }
</script>

{#if session && sender.kind !== "service"}
  <button
    type="button"
    onclick={open}
    class="cursor-pointer rounded-sm text-left underline-offset-2 transition-colors duration-100 hover:text-(--solus-text-primary) hover:underline focus-visible:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-(--solus-accent-border-medium) {className}"
  >{@render children()}</button>
{:else}
  <span class="pointer-events-none {className}">{@render children()}</span>
{/if}

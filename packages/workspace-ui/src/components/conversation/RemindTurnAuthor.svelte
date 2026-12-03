<script lang="ts">
  /**
   * The footer of a card that only its turn's author can answer
   * (docs/plans/provider-terms-compliance.md decision 4): whom it waits on, and
   * one reminder to them. A second reminder changes nothing, so the button stays
   * off after it was sent.
   */
  import type { User } from "@solus/contracts/user";
  import { Button } from "../ui/button";
  import { firstName } from "../users/lib/users";

  interface Props {
    author: User;
    remind: () => Promise<boolean>;
  }

  let { author, remind }: Props = $props();

  const name = $derived(firstName(author.displayName));
  let state = $state<"idle" | "sending" | "sent">("idle");

  async function send(): Promise<void> {
    state = "sending";
    state = (await remind()) ? "sent" : "idle";
  }
</script>

<div class="flex items-center justify-end gap-2" data-testid="remind-turn-author">
  <span class="text-transcript-meta text-(--muted-foreground)">Only {name} can answer this</span>
  <Button variant="ghost" size="sm" disabled={state !== "idle"} onclick={() => void send()}>
    {state === "sent" ? "Reminded" : `Remind ${name}`}
  </Button>
</div>

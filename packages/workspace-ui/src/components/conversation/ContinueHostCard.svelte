<script lang="ts">
  /** The card of `continue_on_host` (docs/plans/continue-on-another-host.md
   *  decision 3): the agent asks to continue the session on another host, and
   *  only the person's click moves the code. The host that the agent's words
   *  matched is chosen; with no match, the person picks one. Continue answers
   *  with that host, Not now declines. A closed card is one line. */
  import { Server as HostIcon } from "@lucide/svelte";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { continueHostAnswers, type ContinueHostAnswer, type ContinueHostAsk } from "@solus/contracts/session-continuation";
  import { requestExpiryText } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import InterruptCard from "./InterruptCard.svelte";
  import { nextOpenTarget } from "../servers/lib/continue-on-host";

  interface Props {
    tabId: string;
    request: QuestionRequest;
    ask: ContinueHostAsk;
    /** Answers another session's card. Unset, the answer goes to this tab's session. */
    answer?: (questionId: string, answers: Record<string, string>) => Promise<boolean>;
  }
  let { tabId, request, ask, answer }: Props = $props();

  const session = getWorkspaceContext();
  const sess = $derived(session.sessionFor(tabId));
  const canDrive = $derived(canDriveSession(runHost(sess?.run), sess?.id, "drive.prompt"));
  const chosenIndex = $derived(ask.targets.findIndex((target) => target.hostId === ask.chosenHostId && target.reason === null));
  let picked = $state<number | null>(null);
  const selected = $derived(picked ?? (chosenIndex >= 0 ? chosenIndex : nextOpenTarget(ask.targets, -1, 1)));
  const selectedTarget = $derived(ask.targets[selected]);
  // One host that the agent's words matched: the card names it, with no list to pick from.
  const isOneChoice = $derived(chosenIndex >= 0 && picked === null);
  let isSending = $state(false);
  let didFail = $state(false);
  const closed = $derived(!!request.expired || !canDrive || isSending);
  let listEl: HTMLDivElement | null = $state(null);

  async function send(choice: ContinueHostAnswer): Promise<void> {
    isSending = true;
    didFail = false;
    const answers = continueHostAnswers(choice);
    const answered = answer
      ? await answer(request.questionId, answers)
      : await session.controls.respondQuestion(tabId, request.questionId, answers);
    isSending = false;
    if (!answered) {
      didFail = true;
      return;
    }
    requestInputFocus({ tabId });
  }

  function onListKeydown(event: KeyboardEvent): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    picked = nextOpenTarget(ask.targets, selected, event.key === "ArrowDown" ? 1 : -1);
    listEl?.querySelector<HTMLElement>(`[data-index="${picked}"]`)?.focus();
  }
</script>

{#if request.expired}
  <p class="m-0 flex min-w-0 items-center gap-2 py-1 text-transcript-meta text-(--muted-foreground)" data-testid="continue-host-card">
    <HostIcon size={14} class="shrink-0" aria-hidden="true" />
    <span class="min-w-0 truncate">Continue on another host: {requestExpiryText(request.expired)}</span>
  </p>
{:else}
  <InterruptCard type="question" title="Continue on another host" testId="continue-host-card">
    <div class="flex min-w-0 flex-col gap-3">
      <div class="flex min-w-0 flex-col gap-1">
        <p class="interrupt-title m-0 wrap-anywhere">
          {isOneChoice && selectedTarget ? `Continue this session on ${selectedTarget.label}?` : "Continue this session on another host?"}
        </p>
        {#if ask.reason}
          <p class="m-0 text-transcript-meta text-pretty text-(--muted-foreground)">{ask.reason}</p>
        {/if}
        <p class="m-0 text-transcript-meta text-pretty text-(--muted-foreground)">The code and the conversation go with it. The next turn runs there.</p>
      </div>

      {#if ask.targets.length === 0}
        <p class="m-0 text-transcript-meta text-(--muted-foreground)">No other host can take this session now.</p>
      {:else if !isOneChoice}
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div bind:this={listEl} class="flex flex-col gap-0.5" role="radiogroup" aria-label="Hosts" onkeydown={onListKeydown}>
          {#each ask.targets as target, index (target.hostId)}
            <button
              type="button"
              role="radio"
              data-index={index}
              aria-checked={index === selected}
              disabled={target.reason !== null || closed}
              tabindex={index === selected ? 0 : -1}
              class="flex min-w-0 items-center gap-2.5 overflow-hidden rounded-lg px-2 py-1.5 text-left outline-none hover:bg-(--solus-surface-hover) focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:cursor-not-allowed aria-checked:bg-(--solus-surface-hover)"
              onclick={() => (picked = index)}
            >
              <HostOperatingSystemIcon os={target.os ?? undefined} size={16} class="shrink-0 text-(--solus-text-secondary)" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate {target.reason ? 'text-(--muted-foreground)' : ''}">{target.label}</span>
                {#if target.reason}
                  <span class="truncate text-transcript-meta text-(--muted-foreground)">{target.reason}</span>
                {/if}
              </span>
            </button>
          {/each}
        </div>
      {/if}

      {#if didFail}<p role="alert" class="m-0 text-transcript-meta text-(--solus-status-error)">The answer did not reach the agent. Try again.</p>{/if}
    </div>
    {#snippet footer()}
      <div class="flex min-w-0 items-center justify-end gap-1">
        {#if !canDrive}
          <span class="text-transcript-meta text-(--muted-foreground)">Waiting for a person who may send prompts</span>
        {:else}
          {#if isOneChoice && ask.targets.length > 1}
            <Button size="sm" variant="ghost" disabled={closed} onclick={() => (picked = chosenIndex)}>Another host…</Button>
          {/if}
          <Button size="sm" variant="ghost" disabled={closed} onclick={() => void send({ status: "declined" })}>Not now</Button>
          <Button
            size="sm"
            disabled={closed || !selectedTarget || selectedTarget.reason !== null}
            onclick={() => selectedTarget && void send({ status: "chosen", hostId: selectedTarget.hostId })}
          >Continue</Button>
        {/if}
      </div>
    {/snippet}
  </InterruptCard>
{/if}

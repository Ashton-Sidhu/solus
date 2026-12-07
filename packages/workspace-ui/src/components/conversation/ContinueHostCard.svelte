<script lang="ts">
  import { Server as HostIcon } from "@lucide/svelte";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { continueHostAnswers, type ContinueHostAnswer, type ContinueHostAsk } from "@solus/contracts/session-continuation";
  import { requestExpiryText } from "@solus/contracts/types";
  import { getWorkspaceContext, serversStore } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import InterruptCard from "./InterruptCard.svelte";
  import { nextOpenTarget } from "../servers/lib/continue-on-host";
  import { hostIsCloud } from "../servers/lib/managed-host";

  interface Props {
    tabId: string;
    request: QuestionRequest;
    ask: ContinueHostAsk;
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
  const isOneChoice = $derived(chosenIndex >= 0);
  const title = $derived(isOneChoice && selectedTarget ? `Continue on ${selectedTarget.label}?` : "Continue on another host?");
  let isSending = $state(false);
  const closed = $derived(!!request.expired || !canDrive || isSending);
  let listEl: HTMLDivElement | null = $state(null);

  async function send(choice: ContinueHostAnswer): Promise<void> {
    isSending = true;
    const answers = continueHostAnswers(choice);
    const answered = answer
      ? await answer(request.questionId, answers)
      : await session.controls.respondQuestion(tabId, request.questionId, answers);
    isSending = false;
    if (answered) requestInputFocus({ tabId });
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
    <span class="min-w-0 truncate">{title} {requestExpiryText(request.expired)}</span>
  </p>
{:else}
  <InterruptCard type="host" {title} testId="continue-host-card">
    {#if ask.reason}
      <p class="m-0 text-sm leading-[1.3125rem] text-pretty text-(--solus-text-secondary)">{ask.reason}</p>
    {/if}
    {#if !isOneChoice && ask.targets.length > 0}
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div bind:this={listEl} class="flex flex-col gap-1.5" role="radiogroup" aria-label="Hosts" onkeydown={onListKeydown}>
        {#each ask.targets as target, index (target.hostId)}
          <button
            type="button"
            role="radio"
            data-index={index}
            aria-checked={index === selected}
            disabled={target.reason !== null || closed}
            tabindex={index === selected ? 0 : -1}
            class="interrupt-choice flex min-w-0 items-center gap-3 overflow-hidden py-2 pr-3 pl-2 text-left"
            onclick={() => (picked = index)}
          >
            <span class="interrupt-choice-icon" aria-hidden="true">
              <HostOperatingSystemIcon os={target.os ?? undefined} cloud={hostIsCloud(serversStore.hostFor(target.hostId))} size={16} />
            </span>
            <span class="min-w-0 flex-1 truncate text-sm font-medium text-(--solus-text-primary)">{target.label}</span>
            {#if target.reason}
              <span class="shrink-0 text-[0.8125rem] text-(--solus-text-secondary)">{target.reason}</span>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
    {#snippet footer()}
      <div class="flex min-w-0 items-center justify-end gap-1">
        <button type="button" class="interrupt-pill is-text" disabled={closed} onclick={() => void send({ status: "declined" })}>Not now</button>
        <button
          type="button"
          class="interrupt-pill is-filled"
          disabled={closed || !selectedTarget || selectedTarget.reason !== null}
          onclick={() => selectedTarget && void send({ status: "chosen", hostId: selectedTarget.hostId })}
        >Continue</button>
      </div>
    {/snippet}
  </InterruptCard>
{/if}

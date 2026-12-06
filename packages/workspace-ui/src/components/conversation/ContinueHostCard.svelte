<script lang="ts">
  import { Server as HostIcon } from "@lucide/svelte";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { continueHostAnswers, type ContinueHostAnswer, type ContinueHostAsk } from "@solus/contracts/session-continuation";
  import { requestExpiryText } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import * as Select from "../ui/select";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import InterruptCard from "./InterruptCard.svelte";
  import { chosenContinueTarget } from "../servers/lib/continue-on-host-picker";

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
  let picked = $state<string | null>(null);
  const target = $derived(chosenContinueTarget(ask.targets, picked ?? ask.chosenHostId));
  let isSending = $state(false);
  const closed = $derived(!!request.expired || !canDrive || isSending);

  async function send(choice: ContinueHostAnswer): Promise<void> {
    isSending = true;
    const answers = continueHostAnswers(choice);
    const answered = answer
      ? await answer(request.questionId, answers)
      : await session.controls.respondQuestion(tabId, request.questionId, answers);
    isSending = false;
    if (answered) requestInputFocus({ tabId });
  }
</script>

{#if request.expired}
  <p class="m-0 flex min-w-0 items-center gap-2 py-1 text-transcript-meta text-(--muted-foreground)" data-testid="continue-host-card">
    <HostIcon size={14} class="shrink-0" aria-hidden="true" />
    <span class="min-w-0 truncate">Continue on another host? {requestExpiryText(request.expired)}</span>
  </p>
{:else}
  <InterruptCard type="question" title="Continue on another host?" testId="continue-host-card">
    <div class="flex min-w-0 flex-col gap-1">
      {#if ask.reason}
        <p class="m-0 text-pretty">{ask.reason}</p>
      {/if}
      <p class="m-0 text-transcript-meta text-pretty text-(--muted-foreground)">
        The session takes its conversation and its code there, uncommitted changes included. Its next turn runs on that host.
      </p>
    </div>
    <Select.Root
      type="single"
      value={target?.hostId ?? ""}
      disabled={closed || ask.targets.length === 0}
      onValueChange={(next) => {
        if (next) picked = next;
      }}
    >
      <Select.Trigger size="sm" aria-label="Host to continue on" class="w-full min-w-0 overflow-hidden">
        {#if target}
          <HostOperatingSystemIcon os={target.os ?? undefined} size={14} class="shrink-0 text-(--solus-text-secondary)" />
          <span class="min-w-0 flex-1 truncate text-left">{target.label}</span>
        {:else}
          <span class="min-w-0 flex-1 truncate text-left text-(--muted-foreground)">No host can take this session</span>
        {/if}
      </Select.Trigger>
      <Select.Content align="start">
        {#each ask.targets as option (option.hostId)}
          <Select.Item value={option.hostId} label={option.label} disabled={option.reason !== null}>
            <HostOperatingSystemIcon os={option.os ?? undefined} size={14} class="shrink-0 text-(--solus-text-secondary)" />
            <span class="truncate">{option.reason === null ? option.label : `${option.label}: ${option.reason}`}</span>
          </Select.Item>
        {/each}
      </Select.Content>
    </Select.Root>
    {#if !canDrive}
      <p class="m-0 text-transcript-meta text-pretty text-(--muted-foreground)">Only someone who can send prompts in this session can continue it or decline.</p>
    {/if}
    {#snippet footer()}
      <div class="flex min-w-0 items-center justify-end gap-1">
        <Button size="sm" variant="ghost" disabled={closed} onclick={() => void send({ status: "declined" })}>Not now</Button>
        <Button
          size="sm"
          disabled={closed || !target}
          onclick={() => target && void send({ status: "chosen", hostId: target.hostId })}
        >Continue</Button>
      </div>
    {/snippet}
  </InterruptCard>
{/if}

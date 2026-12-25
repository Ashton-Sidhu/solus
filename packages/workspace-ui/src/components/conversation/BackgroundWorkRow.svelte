<script lang="ts">
  import {
    ArrowUpRight as ArrowUpRightIcon,
    Bot as SubagentIcon,
    Clock as ScheduleIcon,
    Eye as MonitorIcon,
    GitPullRequest as PullRequestIcon,
    Server as ServerIcon,
    SquareTerminal as CommandIcon,
    Workflow as WorkflowIcon,
  } from "@lucide/svelte";
  import type { BackgroundTask, BackgroundTaskKind, Message } from "@solus/contracts/types";
  import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
  import { formatShellCommand } from "@solus/client-core/tool-call-code";
  import ActivityRow from "./ActivityRow.svelte";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import BackgroundStopButton from "./BackgroundStopButton.svelte";
  import { Button } from "../ui/button";
  import type { BackgroundWait, BackgroundWorkEntry } from "./lib/activity-summary";
  import { revealTurnItem } from "./lib/reveal-in-transcript";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { watchingLabel } from "./lib/pull-request-card";
  import WatchedPullRequestEntry from "./WatchedPullRequestEntry.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import TaskStatusGlyph from "../session/TaskStatusGlyph.svelte";

  interface Props {
    tabId: string;
    wait: BackgroundWait | null;
    actions?: readonly BackgroundTask[];
    entries?: readonly BackgroundWorkEntry[];
    pullRequests?: readonly SessionPullRequestLink[];
    serverAddresses?: readonly string[];
    onShowServers?: () => void;
    onOpenSubagent?: (call: Pick<Message, "id" | "toolId">) => void;
    onStop: () => Promise<void>;
  }
  let { tabId, wait, actions = [], entries = [], pullRequests = [], serverAddresses = [], onShowServers, onOpenSubagent, onStop }: Props = $props();
  const serversText = $derived(
    serverAddresses.length > 1 ? `${serverAddresses[0]} +${serverAddresses.length - 1}` : (serverAddresses[0] ?? ""),
  );

  const KIND_ICONS = {
    command: CommandIcon,
    monitor: MonitorIcon,
    subagent: SubagentIcon,
    workflow: WorkflowIcon,
    schedule: ScheduleIcon,
  } satisfies Record<BackgroundTaskKind, typeof CommandIcon>;

  let isStopping = $state(false);
  const disclosure = getTranscriptDisclosure().forKey("background-work");
  const watching = $derived(pullRequests.length ? watchingLabel(pullRequests) : "");

  function showAgent(event: MouseEvent, cardKey: string): void {
    if (event.currentTarget instanceof HTMLElement) revealTurnItem(event.currentTarget, cardKey);
  }

  function showServers(): void {
    onShowServers?.();
    requestInputFocus();
  }

  async function stop(): Promise<void> {
    if (isStopping) return;
    isStopping = true;
    try {
      await onStop();
    } finally {
      isStopping = false;
    }
  }
</script>

{#snippet commandText()}{wait?.command || serversText}{/snippet}

{#snippet fullText()}
  {#if entries.length}
    <ul class="background-entries" data-testid="background-work-entries">
      {#each entries as entry (entry.key)}
        {@const Icon = KIND_ICONS[entry.kind]}
        <li class="background-entry" class:has-action={!!entry.cardKey || (!!entry.subagentCall && !!onOpenSubagent)} title={entry.kindName}>
          <Icon class="background-entry-icon" aria-label={entry.kindName} />
          {#if entry.isCommand}
            <div class="background-code [&_pre]:max-h-80 [&_pre]:overflow-y-auto [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere" data-slot="tool-call-code">
              <CodeBlock text={formatShellCommand(entry.text)} lang="bash" />
            </div>
          {:else}
            <span class="background-description">{entry.text}{#if entry.needsYou}<span class="text-primary"> · Waiting on you</span>{/if}</span>
          {/if}
          {#if entry.cardKey}
            {@const cardKey = entry.cardKey}
            <Button variant="ghost" size="xs" class="h-5 px-1.5 text-muted-foreground hover:text-foreground" onclick={(event: MouseEvent) => showAgent(event, cardKey)} data-testid="background-work-show-agent">Show</Button>
          {:else if entry.subagentCall && onOpenSubagent}
            {@const call = entry.subagentCall}
            <Button variant="ghost" size="xs" class="h-5 px-1.5 text-muted-foreground hover:text-foreground" onclick={() => onOpenSubagent(call)} data-testid="background-work-open-subagent">Open</Button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else if wait}
    <p class="m-0 whitespace-pre-wrap break-words text-(length:--text-activity-label) leading-relaxed text-muted-foreground">{wait.label}</p>
    {#if wait.command}
      <div class="mt-1.5"><div class="background-code [&_pre]:max-h-80 [&_pre]:overflow-y-auto [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere" data-slot="tool-call-code">
        <CodeBlock text={formatShellCommand(wait.command)} lang="bash" />
      </div></div>
    {/if}
  {/if}
  {#if pullRequests.length}
    <ul class={["background-entries", (entries.length || wait) && "mt-2.5"]}>
      {#each pullRequests as link (`${link.repository}#${link.number}`)}
        <WatchedPullRequestEntry {link} {tabId} />
      {/each}
    </ul>
  {/if}
  {#if serverAddresses.length}
    <div class="background-entry background-servers" data-testid="background-work-servers">
      <ServerIcon class="background-entry-icon" aria-label={serverAddresses.length === 1 ? "Server" : "Servers"} />
      <span class="flex min-w-0 flex-wrap items-center gap-1">
        {#each serverAddresses as address (address)}
          <span class="background-address">{address}</span>
        {/each}
        {#if onShowServers}
          <button type="button" class="background-show-servers" onclick={showServers} data-testid="background-work-show-servers">
            Running servers<ArrowUpRightIcon aria-hidden="true" />
          </button>
        {/if}
      </span>
    </div>
  {/if}
{/snippet}

{#snippet stopRail()}
  <BackgroundStopButton
    label={isStopping ? "Stopping the background work" : "Stop the background work"}
    title={isStopping ? "Stopping…" : "Stop the background work"}
    disabled={isStopping}
    onclick={stop}
    testid="background-work-stop"
  />
{/snippet}

{#each actions as task, index (task.taskId)}
  {@const description = task.description?.trim() || task.taskId}
  <ActivityRow
    rail={!wait && index === 0 ? stopRail : undefined}
    testid="background-action-row"
    multilineTarget
    proseTarget
    foregroundTarget
  >
    {#snippet glyph()}<TaskStatusGlyph status="action" label="Needs you" size={15} showsWord={false} />{/snippet}
    {#snippet label()}<span class="text-primary">Waiting on you</span>{/snippet}
    {#snippet target()}<span class="whitespace-normal wrap-anywhere" title={description}>{description}</span>{/snippet}
  </ActivityRow>
{/each}

{#if wait}
  <ActivityRow
    target={wait.command || serversText ? commandText : undefined}
    rail={stopRail}
    onToggle={() => (disclosure.expanded = !disclosure.expanded)}
    expanded={disclosure.expanded}
    detail={fullText}
    testid="background-work-row"
  >
    {#snippet glyph()}
      {#if wait.agentsNeedYou}
        <TaskStatusGlyph status="question" label={wait.label} size={15} showsWord={false} />
      {:else}
        <span class="flex items-center text-(--solus-status-working)"><DotMatrix mark={wait.agentCardKey ? "delegating" : "background"} /></span>
      {/if}
    {/snippet}
    {#snippet label()}<span class:activity-shimmer={!wait.agentCardKey}>{wait.label}</span>{#if watching}<span class="text-muted-foreground"> · {watching}</span>{/if}{/snippet}
  </ActivityRow>
{:else if pullRequests.length}
  <ActivityRow
    onToggle={() => (disclosure.expanded = !disclosure.expanded)}
    expanded={disclosure.expanded}
    detail={fullText}
    testid="background-work-row"
  >
    {#snippet glyph()}<PullRequestIcon aria-hidden="true" />{/snippet}
    {#snippet label()}{watching}{/snippet}
  </ActivityRow>
{/if}

<style>
  .background-entries {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .background-entry {
    display: grid;
    grid-template-columns: 0.875rem minmax(0, 1fr);
    align-items: start;
    column-gap: 0.5rem;
    font-size: var(--text-activity-label);
    line-height: 1.25rem;
  }

  .background-entry.has-action {
    grid-template-columns: 0.875rem minmax(0, 1fr) auto;
  }

  .background-servers {
    margin-top: 0.625rem;
    align-items: center;
  }

  .background-entry :global(.background-entry-icon) {
    width: 0.875rem;
    height: 0.875rem;
    margin-top: 0.1875rem;
    color: var(--muted-foreground);
  }

  .background-servers :global(.background-entry-icon) {
    margin-top: 0;
  }

  .background-description {
    color: var(--foreground);
    overflow-wrap: anywhere;
  }

  .background-code {
    min-width: 0;
  }

  .background-address {
    padding: 0 0.375rem;
    border-radius: 0.3125rem;
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--foreground);
    font-family: var(--font-mono);
    font-size: var(--text-tool-step);
    line-height: 1.25rem;
  }

  .background-show-servers {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    margin-left: 0.25rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--muted-foreground);
    font-size: var(--text-tool-step);
    cursor: pointer;
    transition: color var(--duration-quick) var(--ease-premium);
  }

  .background-show-servers:hover {
    color: var(--foreground);
  }

  .background-show-servers :global(svg) {
    width: 0.75rem;
    height: 0.75rem;
  }
</style>

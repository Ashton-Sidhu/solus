<script lang="ts">
  import type { Activity } from "@solus/contracts/activity";
  import { modelLabelFor, type AgentId } from "@solus/contracts/types";
  import type { UserId } from "@solus/contracts/user";
  import { ArrowRight as ArrowRightIcon, Code as CodeIcon } from "@lucide/svelte";
  import UserChip from "../users/UserChip.svelte";
  import ClaudeIcon from "../ClaudeIcon.svelte";
  import OpenAIBlossom from "../pickers/OpenAIBlossom.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { activityLine } from "./lib/activity-line";

  interface Props {
    activity: Activity;
    self: UserId | null;
    short?: boolean;
    title?: string;
    targetModel?: string | null;
  }
  let { activity, self, short = false, title, targetModel = null }: Props = $props();

  const line = $derived(activityLine(activity, self));
  const models = $derived.by(() => {
    if (activity.kind !== "agent_switched" || !activity.fromProvider) return null;
    const from = modelLabelFor(activity.fromProvider, activity.fromModel);
    const to = targetModel ?? modelLabelFor(activity.provider, activity.model);
    return from && to ? { fromProvider: activity.fromProvider, from, toProvider: activity.provider, to } : null;
  });
</script>

{#snippet agentGlyph(provider: AgentId)}
  {#if provider === "claude-code"}
    <span class="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center text-(--solus-accent)"><ClaudeIcon size={11} /></span>
  {:else if provider === "codex"}
    <span class="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center text-(--solus-text-primary)"><OpenAIBlossom size={11} fill="currentColor" /></span>
  {:else if provider === "antigravity"}
    <span class="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center"><ProviderMark mark="antigravity" size={12} transparent /></span>
  {:else}
    <span class="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center text-(--solus-accent)"><CodeIcon size={11} /></span>
  {/if}
{/snippet}

<span data-testid="activity-row" data-activity={activity.kind} class={short ? "inline-flex max-w-full min-w-0 items-center gap-1 align-top" : ""}
  >{#if line.person}<UserChip user={line.person} {short} />{" "}{:else if line.who}{line.who}{" "}{/if}{#if models}<span
      class="inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle"
      ><span class="inline-flex min-w-0 items-center gap-1"
        >{@render agentGlyph(models.fromProvider)}<span class="truncate">{models.from}</span></span
      ><ArrowRightIcon size={12} class="flex-shrink-0 text-(--solus-text-tertiary)" /><span
        class="inline-flex min-w-0 items-center gap-1 text-(--solus-accent)"
        >{@render agentGlyph(models.toProvider)}<span class="truncate">{models.to}</span></span
      ></span
    >{:else}{#if short}<span class="truncate">{line.predicate}</span>{:else}{line.predicate}{/if}{#if title}{" "}<span class="inline-block max-w-50 truncate align-bottom text-(--solus-accent)">{title}</span>{/if}{/if}</span
>

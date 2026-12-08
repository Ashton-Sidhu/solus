<script lang="ts">
  import {
    Bot as AgentsIcon,
    Check as CheckIcon,
    FolderGit2 as ProjectIcon,
    Lock as LockIcon,
    Server as MachineIcon,
  } from "@lucide/svelte";
  import BrandIcon from "@iconify/svelte";
  import { onMount } from "svelte";
  import type { RunConfig } from "@solus/contracts/types";
  import { modelLabelFor } from "@solus/contracts/types";
  import { cn } from "../../lib/utils";
  import { getStatusBarContext, seatProviderOf } from "../../contexts";
  import { agentNeedsConnection, openAgentConnect } from "../../contexts/seats/agent-connection";
  import { checkoutGit, checkoutPlace, runHost } from "../../contexts/workspace/run-location";
  import { Button } from "../ui/button";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import { seatAccount, seatLabel } from "../seats/lib/seat-copy";
  import { cloudOnboardingStore as cloud } from "./cloud-onboarding.store.svelte";
  import { getStartedList, type DraftAgentSetup, type GetStartedItem } from "./lib/get-started";

  interface Props {
    run: RunConfig;
    sourceId: string;
    class?: string;
  }

  let { run, sourceId, class: className }: Props = $props();

  const headingId = $props.id();
  const statusBar = getStatusBarContext();
  const ctx = $derived(statusBar.ctxForRun(run));
  const host = $derived(runHost(run));
  const provider = $derived(seatProviderOf(run.provider));
  const cwd = $derived(checkoutGit(run)?.worktreePath ?? checkoutPlace(run)?.path ?? ctx.workingDirectory);
  const needsConnection = $derived(agentNeedsConnection(host, run.provider, cwd));

  let requiredAgent: string | null = null;
  const agent = $derived.by((): DraftAgentSetup | null => {
    if (!provider || !host) return null;
    const key = `${host}|${provider}`;
    if (needsConnection) requiredAgent = key;
    else if (requiredAgent !== key) return null;
    return {
      label: seatLabel(provider),
      account: seatAccount(provider),
      model: modelLabelFor(run.provider, ctx.model) ?? "",
      state: needsConnection ? "required" : "done",
    };
  });

  const list = $derived(
    getStartedList(agent, cloud.accountLoaded && !cloud.isOpen ? cloud.getStartedFacts : null),
  );

  const ICONS = {
    machine: MachineIcon,
    agents: AgentsIcon,
    project: ProjectIcon,
  };

  onMount(() => {
    if (cloud.isCloud) cloud.refreshGetStarted();
  });
</script>

{#snippet itemIcon(item: GetStartedItem, isNext: boolean)}
  <span
    class={cn(
      "flex size-8 shrink-0 items-center justify-center rounded-lg border",
      item.state === "done"
        ? "border-transparent bg-(--solus-status-complete-bg) text-(--solus-status-complete)"
        : "border-(--hairline) text-(--solus-text-secondary)",
      isNext && item.state !== "done" && "bg-card",
    )}
    aria-hidden="true"
  >
    {#if item.state === "done"}
      <CheckIcon size={16} strokeWidth={2.2} />
    {:else if item.id === "agent" && provider}
      <ProviderMark mark={providerMark(provider)} size={16} transparent />
    {:else if item.id === "github"}
      <BrandIcon icon="simple-icons:github" width={16} height={16} />
    {:else if item.id !== "agent"}
      {@const Icon = ICONS[item.id]}
      <Icon size={16} />
    {/if}
  </span>
{/snippet}

{#snippet itemText(item: GetStartedItem, isNext: boolean)}
  <span class="flex min-w-0 flex-1 flex-col gap-px">
    <span
      class={cn(
        "text-sm",
        item.state === "done"
          ? "text-(--solus-text-tertiary)"
          : isNext
            ? "font-medium text-(--solus-text-primary)"
            : "font-medium text-(--solus-text-secondary)",
      )}>{item.label}</span
    >
    <span class="text-[13px] leading-[1.125rem] text-pretty text-(--solus-text-tertiary)">{item.detail}</span>
  </span>
{/snippet}

{#if list.items.length > 0}
  <section class={cn("flex w-full flex-col px-1", className)} aria-labelledby={headingId}>
    <h2 id={headingId} class="m-0 flex items-baseline gap-2 px-4 pb-2 text-[13px] leading-[1.125rem] font-normal">
      <span class="font-medium text-(--solus-text-secondary)">Setup</span>
      <span class="text-(--solus-text-tertiary)">{list.doneCount} of {list.items.length} done</span>
    </h2>
    {#each list.items as item (item.id)}
      {@const isNext = item.id === list.nextItemId}
      {#if item.id === "agent" && item.state === "required"}
        <button
          type="button"
          data-testid="setup-agent-row"
          onclick={() => openAgentConnect(sourceId)}
          class={cn(
            "flex w-full items-center gap-3.5 rounded-xl py-3 pr-3 pl-4 text-left transition-colors hover:bg-(--wash-2) focus-visible:outline-2 focus-visible:outline-ring",
            isNext && "bg-(--wash-1)",
          )}
        >
          {@render itemIcon(item, isNext)}
          {@render itemText(item, isNext)}
          <span class="flex shrink-0 items-center justify-end gap-1.5 text-[13px] font-medium text-(--solus-accent) @min-[36rem]/pane:w-37.5">
            <LockIcon size={14} aria-hidden="true" />
            <span class="@max-[30rem]/pane:sr-only">Required to send</span>
          </span>
        </button>
      {:else}
        <div class={cn("flex items-center gap-3.5 rounded-xl py-3 pr-3 pl-4", isNext && "bg-(--wash-1)")}>
          {@render itemIcon(item, isNext)}
          {@render itemText(item, isNext)}
          <span class="flex shrink-0 justify-end @min-[36rem]/pane:w-37.5">
            {#if item.state === "done"}
              <span class="text-[13px] font-medium text-(--solus-status-complete)">Done</span>
            {:else if item.action}
              {@const action = item.action}
              <Button
                variant="outline"
                class="h-8 px-3.5 text-sm font-medium text-(--solus-text-secondary) pointer-coarse:min-h-11"
                onclick={() => cloud.reopenAt(action.step)}
              >
                {action.label}
              </Button>
            {/if}
          </span>
        </div>
      {/if}
    {/each}
  </section>
{/if}

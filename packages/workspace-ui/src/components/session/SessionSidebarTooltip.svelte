<script lang="ts">
  import TaskIcon from "../ui/TaskIcon.svelte";
  import {
    AlarmClock as SnoozedIcon,
    CalendarClock as CreatedIcon,
    CircleCheck as DoneIcon,
    Cloud as CloudIcon,
    FolderOpen as PathIcon,
    GitBranch as GitBranchIcon,
    GitPullRequest as PullRequestIcon,
    Laptop as LaptopIcon,
    User as OwnerIcon,
  } from "@lucide/svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "../servers/lib/managed-host";
  import type { AttentionState, LiveMarkFacts } from "../../lib/sessionUtils";
  import { attentionLabel } from "../../lib/sessionUtils";
  import { sessionLifecycleLabel } from "./lib/session-lifecycle";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { projectsStore, getSettingsContext } from "../../contexts";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { worktreeDisplayName } from "../../lib/git-context";
  import { AGENT_LABELS, modelLabelFor, type AgentId } from "@solus/contracts/types";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark, providerName } from "../insights/lib/provider";
  import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
  import { sidebarTooltipItemsOf } from "./lib/sidebar-row-hover";
  import type { SidebarRowSampleHost } from "./lib/sidebar-row-preview";
  import type { SidebarSession } from "./lib/sidebar-rows";

  interface Props {
    title: string;
    projectKey?: string;
    groupKey?: string;
    projectId?: string;
    projectLabel?: string;
    taskTitle?: string;
    taskOthers?: number;
    branchName?: string | null;
    serverId?: string | null;
    isCloudCopy?: boolean;
    provider?: AgentId | null;
    modelId?: string | null;
    attention?: AttentionState;
    limitResetsAt?: number;
    live?: LiveMarkFacts;
    isGuest?: boolean;
    lifecycle?: Pick<SidebarSession, "lifecycle" | "snoozedUntil" | "completedAt">;
    pullRequest?: string;
    ownerName?: string;
    path?: string;
    createdAt?: number;
    sampleHost?: SidebarRowSampleHost | null;
  }

  let {
    title,
    projectKey,
    groupKey,
    projectId,
    projectLabel,
    taskTitle,
    taskOthers = 0,
    branchName,
    serverId,
    isCloudCopy = false,
    provider,
    modelId,
    attention,
    limitResetsAt,
    live,
    isGuest = false,
    lifecycle,
    pullRequest,
    ownerName,
    path,
    createdAt,
    sampleHost = null,
  }: Props = $props();

  const settings = getSettingsContext();
  const lines = $derived(sidebarTooltipItemsOf(settings.sidebarTooltipItems).shown);

  const host = $derived(serversStore.hostFor(serverId));
  const isRemote = $derived(sampleHost ? !!sampleHost.os || sampleHost.cloud : !!host && !host.local);
  const remoteOs = $derived(sampleHost ? sampleHost.os : host && "os" in host ? host.os : undefined);
  const isCloudHost = $derived(sampleHost ? sampleHost.cloud : hostIsCloud(host));
  const hostLabel = $derived(sampleHost?.label ?? (isCloudCopy ? "Cloud copy" : isRemote ? host?.label : "Local"));
  const projectName = $derived(projectId ? projectsStore.projectOf(projectId)?.name : undefined);
  const resolvedProjectLabel = $derived(
    projectName ?? projectLabel ?? (projectKey ? hostPathBaseName(projectKey) : undefined),
  );
  const resolvedBranchLabel = $derived(branchName ? worktreeDisplayName(branchName) : "");
  const mark = $derived(providerMark(provider));
  const agentLabel = $derived(
    modelLabelFor(provider, modelId) ?? (provider ? providerName(provider) ?? AGENT_LABELS[provider] : null),
  );
  const lifecycleLabel = $derived(lifecycle ? sessionLifecycleLabel(lifecycle, Date.now()) : null);
  const createdLabel = $derived(
    createdAt ? `Started ${new Date(createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : null,
  );
</script>

<TooltipUI.Content
  side="right"
  align="start"
  sideOffset={4}
  class="items-stretch whitespace-normal p-0 text-left font-normal"
>
  <div class="flex min-w-0 max-w-96 flex-col gap-2 p-3">
    <div class="min-w-0 truncate text-workspace-chrome font-medium text-(--solus-text-primary)">
      {title}
    </div>
    <div class="grid gap-1.5 pl-0.5 text-workspace-chrome text-(--solus-text-tertiary) empty:hidden">
      {#each lines as line (line)}
        {#if line === "project" && resolvedProjectLabel}
          <div class="flex min-w-0 items-center gap-2">
            {#if groupKey && projectKey && isAbsoluteHostPath(projectKey)}
              <ProjectFavicon projectKey={groupKey} {projectId} class="size-3.5 shrink-0" />
            {:else}
              <LaptopIcon class="size-3.5 shrink-0" />
            {/if}
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{resolvedProjectLabel}</span>
          </div>
        {:else if line === "task" && taskTitle}
          <div class="flex min-w-0 items-center gap-2">
            <TaskIcon class="size-3.5 shrink-0" />
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{taskTitle}</span>
            {#if taskOthers > 0}
              <span class="shrink-0 tabular-nums text-(--solus-text-tertiary)">+{taskOthers}</span>
            {/if}
          </div>
        {:else if line === "agent" && agentLabel}
          <div class="flex min-w-0 items-center gap-2">
            <span class="flex w-3.5 shrink-0 items-center justify-center">
              <ProviderMark {mark} size={11} transparent />
            </span>
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{agentLabel}</span>
          </div>
        {:else if line === "host" && !isGuest}
          <div class="flex min-w-0 items-center gap-2">
            {#if isCloudCopy}
              <CloudIcon class="size-3.5 shrink-0" />
            {:else if isRemote}
              <HostOperatingSystemIcon os={remoteOs} cloud={isCloudHost} class="size-3.5 shrink-0" />
            {:else}
              <LaptopIcon class="size-3.5 shrink-0" />
            {/if}
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{hostLabel}</span>
          </div>
        {:else if line === "branch" && resolvedBranchLabel}
          <div class="flex min-w-0 items-center gap-2">
            <GitBranchIcon class="size-3.5 shrink-0" />
            <MiddleTruncate value={resolvedBranchLabel} class="text-(--solus-text-secondary)" />
          </div>
        {:else if line === "status" && attention}
          <div class="text-(--solus-text-secondary)">{attentionLabel(attention, limitResetsAt, live)}</div>
        {:else if line === "lifecycle" && lifecycleLabel}
          <div class="flex min-w-0 items-center gap-2">
            {#if lifecycle?.lifecycle === "snoozed"}
              <SnoozedIcon class="size-3.5 shrink-0" />
            {:else}
              <DoneIcon class="size-3.5 shrink-0" />
            {/if}
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{lifecycleLabel}</span>
          </div>
        {:else if line === "pullRequest" && pullRequest}
          <div class="flex min-w-0 items-center gap-2">
            <PullRequestIcon class="size-3.5 shrink-0" />
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{pullRequest}</span>
          </div>
        {:else if line === "owner" && ownerName}
          <div class="flex min-w-0 items-center gap-2">
            <OwnerIcon class="size-3.5 shrink-0" />
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{ownerName}</span>
          </div>
        {:else if line === "path" && path && !isGuest}
          <div class="flex min-w-0 items-center gap-2">
            <PathIcon class="size-3.5 shrink-0" />
            <MiddleTruncate value={path} class="text-(--solus-text-secondary)" />
          </div>
        {:else if line === "created" && createdLabel}
          <div class="flex min-w-0 items-center gap-2">
            <CreatedIcon class="size-3.5 shrink-0" />
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{createdLabel}</span>
          </div>
        {/if}
      {/each}
    </div>
  </div>
</TooltipUI.Content>

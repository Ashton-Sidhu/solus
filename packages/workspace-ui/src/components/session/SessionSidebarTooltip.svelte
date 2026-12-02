<script lang="ts">
  import TaskIcon from "../ui/TaskIcon.svelte";
  import {
    AlarmClock as SnoozedIcon,
    CalendarClock as CreatedIcon,
    CircleCheck as DoneIcon,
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
  import { codebasesStore, getSettingsContext } from "../../contexts";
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
    /** The project, as `projectsStore` keys it, for the favicon. */
    groupKey?: string;
    /** The codebase of the session: its mark is the codebase's badge. */
    codebaseId?: string;
    projectLabel?: string;
    /** The task this session belongs to, when the row names one. */
    taskTitle?: string;
    branchName?: string | null;
    serverId?: string | null;
    provider?: AgentId | null;
    modelId?: string | null;
    attention?: AttentionState;
    /** While rate limited: when the provider window reopens, in epoch ms. */
    limitResetsAt?: number;
    /** The agent activity and the host's reach, for a live state's sentence. */
    live?: LiveMarkFacts;
    /** A share link's guest is not told which host runs the session (host-sharing.md §10). */
    isGuest?: boolean;
    /** Snoozed or done, with its time, for the lifecycle line. */
    lifecycle?: Pick<SidebarSession, "lifecycle" | "snoozedUntil" | "completedAt">;
    /** The pull request the row names, as `#number title`. */
    pullRequest?: string;
    /** Who owns a shared session. */
    ownerName?: string;
    /** The folder the session works in. */
    path?: string;
    /** When the session started, in epoch ms. */
    createdAt?: number;
    /** The Session rows preview: the host a sample names, in place of a connected host. */
    sampleHost?: SidebarRowSampleHost | null;
  }

  let {
    title,
    projectKey,
    groupKey,
    codebaseId,
    projectLabel,
    taskTitle,
    branchName,
    serverId,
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

  // The lines the person chose, in their order (`sidebarTooltipItems`); the title always shows.
  const settings = getSettingsContext();
  const lines = $derived(sidebarTooltipItemsOf(settings.sidebarTooltipItems).shown);

  const host = $derived(serversStore.hostFor(serverId));
  const isRemote = $derived(sampleHost ? !!sampleHost.os || sampleHost.cloud : !!host && !host.local);
  // A host Solus no longer has a saved entry for names no operating system;
  // the icon falls back to a globe in that case.
  const remoteOs = $derived(sampleHost ? sampleHost.os : host && "os" in host ? host.os : undefined);
  const isCloudHost = $derived(sampleHost ? sampleHost.cloud : hostIsCloud(host));
  const hostLabel = $derived(sampleHost?.label ?? (isRemote ? host?.label : "Local"));
  // A session in a codebase this client knows names the codebase, as its row and its mark do.
  const codebaseName = $derived(codebaseId ? codebasesStore.codebaseOf(codebaseId)?.name : undefined);
  const resolvedProjectLabel = $derived(
    codebaseName ?? projectLabel ?? (projectKey ? hostPathBaseName(projectKey) : undefined),
  );
  const resolvedBranchLabel = $derived(branchName ? worktreeDisplayName(branchName) : "");
  const mark = $derived(providerMark(provider));
  const agentLabel = $derived(
    modelLabelFor(provider, modelId) ?? (provider ? providerName(provider) ?? AGENT_LABELS[provider] : null),
  );
  // Read when the tooltip opens; it is shut again before a minute matters.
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
              <ProjectFavicon projectKey={groupKey} {codebaseId} class="size-3.5 shrink-0" />
            {:else}
              <LaptopIcon class="size-3.5 shrink-0" />
            {/if}
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{resolvedProjectLabel}</span>
          </div>
        {:else if line === "task" && taskTitle}
          <div class="flex min-w-0 items-center gap-2">
            <TaskIcon class="size-3.5 shrink-0" />
            <span class="min-w-0 truncate text-(--solus-text-secondary)">{taskTitle}</span>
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
            {#if isRemote}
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

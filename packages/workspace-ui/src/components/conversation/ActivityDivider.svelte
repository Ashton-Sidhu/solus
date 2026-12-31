<script lang="ts">
  import { claudeAutoFallbackText } from "@solus/contracts/claude-auto-mode";
  import type { Activity } from "@solus/contracts/activity";
  import { FolderGit2 as ProjectBadgeIcon, GitFork as GitForkIcon, CirclePlus as PlusCircleIcon } from "@lucide/svelte";
  import { projectsStore, getWorkspaceContext, getPlanStore, groupKeyFor } from "../../contexts";
  import { agentLabel } from "../../lib/agentAvailability";
  import ActivityRow from "../activity/ActivityRow.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import TranscriptDivider from "./TranscriptDivider.svelte";
  import WorktreeOfferCard from "./WorktreeOfferCard.svelte";
  import { projectDividerName, folderDividerName } from "./lib/project-divider";
  import { projectItemIdOf } from "../../contexts/projects/project-items";
  import { worktreeDividerName } from "./lib/worktree-divider";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import { runHost } from "../../contexts/workspace/run-location";

  interface Props {
    activity: Activity;
    tabId: string;
    skipMotion: boolean;
    targetModel: string | null;
    navigateToSourceSession: (sessionId: string) => Promise<void>;
  }
  let { activity, tabId, skipMotion, targetModel, navigateToSourceSession }: Props = $props();
  const session = getWorkspaceContext();
  const planStore = getPlanStore();
  const sess = $derived(session.sessionFor(tabId));
  const self = $derived(sess ? presenceStore.currentUserId(runHost(sess.run)) : null);
</script>

{#if activity.kind === "forked"}
  <TranscriptDivider
    glyphClass="text-(--solus-accent)"
    ariaLabel="Navigate to source session"
    onclick={() => navigateToSourceSession(activity.sourceSessionId)}
    testid="fork-session-message"
    {skipMotion}
  >
    {#snippet glyph()}<GitForkIcon size={12} />{/snippet}
    <ActivityRow {activity} {self} short title={`"${activity.sourceTitle || "session"}"`} />
  </TranscriptDivider>
{:else if activity.kind === "moved_to_worktree"}
  {@const movedCheckout = sess ? session.environment.checkouts.get(runHost(sess.run), activity.path) : undefined}
  <TranscriptDivider glyphClass="text-(--solus-accent)" testid="worktree-moved-message" {skipMotion}>
    {#snippet glyph()}<GitForkIcon size={12} />{/snippet}
    <ActivityRow
      {activity}
      {self}
      short
      title={worktreeDividerName(activity, movedCheckout ? movedCheckout.checkout : session.environment.environmentFor(sess?.run).checkout)}
    />
  </TranscriptDivider>
{:else if activity.kind === "moved_to_folder"}
  {@const holding = sess && !activity.chat ? projectsStore.projectsOfFolder({ serverId: runHost(sess.run), path: activity.path })[0] : undefined}
  {@const folderName = folderDividerName(activity, holding)}
  <TranscriptDivider
    timestamp={activity.at}
    ariaLabel={holding ? `Open the project ${folderName}` : undefined}
    onclick={holding ? () => session.openProjectPage(projectItemIdOf(holding)) : undefined}
    testid="folder-moved-message"
    {skipMotion}
  >
    {#snippet glyph()}<ProjectFavicon projectKey={sess ? groupKeyFor(runHost(sess.run), activity.path) : activity.path} projectId={holding?.id ?? null} class="size-3.5" />{/snippet}
    <ActivityRow {activity} {self} short title={folderName} />
  </TranscriptDivider>
{:else if activity.kind === "codebase_formed"}
  {@const projectName = projectDividerName(activity, projectsStore.projectOf(activity.codebaseId))}
  <TranscriptDivider
    glyphClass="text-(--solus-accent)"
    ariaLabel="Open the project {projectName}"
    onclick={() => session.openProjectPage(projectItemIdOf(projectsStore.projectOf(activity.codebaseId) ?? { id: activity.codebaseId }))}
    testid="project-formed-message"
    {skipMotion}
  >
    {#snippet glyph()}<ProjectBadgeIcon size={12} />{/snippet}
    <ActivityRow {activity} {self} short title={projectName} />
  </TranscriptDivider>
{:else if activity.kind === "claude_auto_fallback"}
  <TranscriptDivider testid="claude-auto-fallback" {skipMotion}>
    {claudeAutoFallbackText(activity.restriction)}
  </TranscriptDivider>
{:else if activity.kind === "worktree_space_reclaimed"}
  <TranscriptDivider testid="worktree-space-reclaimed" {skipMotion}>
    <ActivityRow {activity} {self} />
  </TranscriptDivider>
{:else if activity.kind === "worktree_offered"}
  <WorktreeOfferCard offer={activity} {tabId} />
{:else if activity.kind === "agent_switched"}
  <TranscriptDivider timestamp={activity.at} testid="agent-handoff-message" {skipMotion}>
    <ActivityRow {activity} {self} short {targetModel} title={agentLabel(activity.provider)} />
  </TranscriptDivider>
{:else if activity.kind === "plan_decided" && activity.newSessionId}
  <TranscriptDivider
    glyphClass="text-(--solus-accent)"
    timestamp={activity.at}
    ariaLabel="Open the plan"
    onclick={() => void session.openPlanModal(activity.planId)}
    testid="plan-new-session-message"
    {skipMotion}
  >
    {#snippet glyph()}<PlusCircleIcon size={12} />{/snippet}
    <ActivityRow {activity} {self} short title={`"${planStore.get(activity.planId)?.title || "the plan"}"`} />
  </TranscriptDivider>
{:else}
  <TranscriptDivider timestamp={activity.at} testid="activity" {skipMotion}>
    <ActivityRow {activity} {self} short />
  </TranscriptDivider>
{/if}

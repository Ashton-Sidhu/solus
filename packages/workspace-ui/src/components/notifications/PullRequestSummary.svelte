<script lang="ts">
  import { Check, Clock3, GitPullRequest, TriangleAlert, X } from "@lucide/svelte";
  import { pullRequestNotice } from "./lib/notification-list";
  import type { SubjectEvent } from "@solus/contracts/notifications";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import { checksPresentation } from "../prs/lib/checks";

  let { event, pr }: { event: SubjectEvent; pr: PullRequest | null } = $props();

  const notice = $derived(pullRequestNotice(event, pr));
  const checks = $derived(pr && (pr.checks || pr.checksLoadFailed)
    ? checksPresentation(pr.checks, pr.headSha, pr.checksLoadFailed).state : pr?.checksState);
  const showChecks = $derived(checks && checks !== "none" && !(checks === "failing" && event.facts.kind === "pr.checks_failed"));
</script>

<div class="flex min-w-0 flex-1 flex-col gap-2">
  <div class="flex items-start gap-2 text-workspace-chrome leading-5 font-medium">
    {#if notice.conflict}
      <TriangleAlert size={17} class="mt-0.5 shrink-0 text-(--solus-diff-removed-text)" />
    {:else}
      <GitPullRequest size={17} class="mt-0.5 shrink-0 text-muted-foreground" />
    {/if}
    <span class="min-w-0 break-words">{notice.label}</span>
  </div>
  {#if (pr && pr.changedFiles !== null) || showChecks}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 pl-[25px] @max-[17rem]/entry:pl-0 text-chrome-dense text-(--solus-text-secondary)">
      {#if pr && pr.changedFiles !== null}
        <span class="flex flex-wrap items-center gap-x-2">
          {pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"} changed
          <span class="flex gap-1.5 font-mono text-xs font-medium">
            <span class="text-(--solus-diff-added-text-vivid)">+{pr.additions}</span>
            <span class="text-(--solus-diff-removed-text)">−{pr.deletions}</span>
          </span>
        </span>
        {#if showChecks}<span aria-hidden="true" class="h-3.5 w-px bg-border @max-[42rem]/entry:hidden"></span>{/if}
      {/if}
      {#if showChecks}
        <span class="inline-flex items-center gap-1">
          {#if checks === "passing"}<Check size={15} class="text-(--solus-diff-added-text-vivid)" />Checks passed
          {:else if checks === "failing"}<X size={15} class="text-(--solus-diff-removed-text)" />Checks failed
          {:else if checks === "pending"}<Clock3 size={14} />Checks pending
          {:else}Checks unavailable{/if}
        </span>
      {/if}
    </div>
  {/if}
</div>

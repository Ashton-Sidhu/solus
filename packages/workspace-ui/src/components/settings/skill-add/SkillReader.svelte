<script lang="ts">
  import { TriangleAlert } from "@lucide/svelte";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { Button } from "../../ui/button";
  import { Checkbox } from "../../ui/checkbox";
  import type { SkillAddVerb, SkillNameConflict, SkillRowState } from "./lib/skill-add-steps";
  import { skillSourceSite, type SkillReaderAction, type SkillReaderNotice } from "@solus/client-core/skill-reader-notice";
  import type { SkillPreviewState } from "../skill-browser/skill-previews.svelte";
  import SkillReaderFrame from "../skill-browser/SkillReaderFrame.svelte";

  interface Props {
    skill: RemoteSkill;
    preview: SkillPreviewState;
    notice: SkillReaderNotice | null;
    verb: SkillAddVerb;
    isPresent: boolean;
    isChosen: boolean;
    conflict: SkillNameConflict | undefined;
    installState: SkillRowState | undefined;
    installError: string | undefined;
    doneNote: string;
    backLabel: string;
    hasRepositoryLink: boolean;
    ontoggle: (isChosen: boolean) => void;
    onaction: (action: SkillReaderAction) => void;
    onreadrepository: () => void;
    onretryinstall: () => void;
    onback: () => void;
  }

  let {
    skill, preview, notice, verb, isPresent, isChosen, conflict, installState, installError, doneNote, backLabel,
    hasRepositoryLink, ontoggle, onaction, onreadrepository, onretryinstall, onback,
  }: Props = $props();

  const site = $derived(skillSourceSite(skill));
  const presentLabel = $derived(verb === "Install" ? "Installed" : "In your profile");
  const actionLabels = $derived({ "open-source": `Open on ${site}`, "add-token": "Add a token", retry: "Try again" });
</script>

<SkillReaderFrame skillId={skill.id} name={skill.name} {preview} source={{ url: skill.url, label: site }} {backLabel} {onback}
  notice={notice && { text: notice.text, action: { label: actionLabels[notice.action], run: () => onaction(notice.action) } }}
  callout={installState === "failed" ? failure : undefined}>
  {#snippet action()}
    {#if isPresent}
      <span class="pr-2.5 pl-3.5 text-muted-foreground">{presentLabel}</span>
    {:else if installState === undefined}
      <label class="flex h-full cursor-pointer items-center gap-2 pr-3 pl-3.5 select-none">
        <Checkbox checked={isChosen} onCheckedChange={(value) => ontoggle(value === true)} />{isChosen ? "Chosen" : "Choose"}
      </label>
    {:else}
      <span class={["pr-2.5 pl-3.5", installState === "failed" ? "text-(--solus-status-error)" : "text-muted-foreground"]}>
        {installState === "done" ? presentLabel : installState === "failed" ? (verb === "Install" ? "Not installed" : "Not added") : installState === "working" ? (verb === "Install" ? "Installing…" : "Adding…") : "Waiting"}
      </span>
    {/if}
  {/snippet}
  {#snippet facts()}
    <p class="m-0 text-[13px] leading-5 text-muted-foreground">
      {skill.repo}{#if skill.installs}{" "}· {skill.installs} installs{/if}{#if hasRepositoryLink}{" "}· <button type="button" class="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-primary outline-none hover:underline focus-visible:underline" onclick={onreadrepository}>All from this repo</button>{/if}
    </p>
    {#if conflict && installState === undefined}
      <p class="m-0 flex items-start gap-1.5 text-[13px] leading-5 text-(--solus-text-secondary)">
        <TriangleAlert size={14} class="mt-0.75 shrink-0 text-(--warning)" aria-hidden="true" />
        Replaces {skill.name}{conflict.installedFrom ? ` from ${conflict.installedFrom}` : ""}, which is {verb === "Install" ? "installed" : "in your profile"} now
      </p>
    {/if}
    {#if installState === "done"}
      <p class="m-0 text-[13px] leading-5 text-muted-foreground">{doneNote}</p>
    {/if}
  {/snippet}
</SkillReaderFrame>

{#snippet failure()}
  <div class="mt-5 flex flex-col items-start gap-2.5 rounded-xl bg-(--wash-2) px-4 py-3.5" role="alert">
    <p class="m-0 text-sm font-medium text-foreground">This skill was not {verb === "Install" ? "installed" : "added"}</p>
    <p class="m-0 max-h-40 overflow-y-auto text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{installError}</p>
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={onretryinstall}>Try again</Button>
  </div>
{/snippet}

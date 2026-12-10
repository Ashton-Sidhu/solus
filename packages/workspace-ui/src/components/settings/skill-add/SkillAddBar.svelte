<script lang="ts">
  import { formatComboText } from "../../../lib/keybindings/match";
  import { Button } from "../../ui/button";
  import type { SkillAddPhase, SkillAddVerb } from "./lib/skill-add-steps";

  interface Props {
    phase: SkillAddPhase;
    verb: SkillAddVerb;
    selectedCount: number;
    replacedCount: number;
    batchCount: number;
    doneCount: number;
    failedCount: number;
    onclear: () => void;
    oninstall: () => void;
    onaddmore: () => void;
    onclose: () => void;
  }

  let { phase, verb, selectedCount, replacedCount, batchCount, doneCount, failedCount, onclear, oninstall, onaddmore, onclose }: Props = $props();

  const past = $derived(verb === "Install" ? "installed" : "added");
  const installKeys = formatComboText({ mod: true, code: "Enter" });
</script>

<div class="pointer-events-auto flex h-11 items-center gap-1.5 rounded-full border border-(--solus-popover-border) bg-(--solus-popover-bg) pr-1.5 pl-4 text-workspace-chrome whitespace-nowrap shadow-[var(--solus-popover-shadow)] pointer-coarse:h-13" role="toolbar" aria-label="Chosen skills">
  {#if phase === "install"}
    <span class="pr-2.5 font-medium tabular-nums" role="status">{verb === "Install" ? "Installing" : "Adding"} {Math.min(doneCount + failedCount + 1, batchCount)} of {batchCount}</span>
  {:else if phase === "done"}
    <span class="pr-1 font-medium tabular-nums" role="status">{#if doneCount > 0}{doneCount} {past}{/if}{#if doneCount > 0 && failedCount > 0},{" "}{/if}{#if failedCount > 0}<span class="text-(--solus-status-error)">{failedCount} failed</span>{/if}</span>
    <Button variant="ghost" size="sm" class="rounded-full text-muted-foreground pointer-coarse:min-h-11" onclick={onaddmore}>Add more</Button>
    <Button size="sm" class="rounded-full pointer-coarse:min-h-11" onclick={onclose}>Done</Button>
  {:else}
    <span class="pr-1 font-medium tabular-nums">{selectedCount} selected{#if replacedCount > 0}<span class="font-normal text-muted-foreground">{" "}· replaces {replacedCount}</span>{/if}</span>
    <Button variant="ghost" size="sm" class="rounded-full text-muted-foreground pointer-coarse:min-h-11" onclick={onclear}>Clear</Button>
    <Button size="sm" class="rounded-full font-medium! pointer-coarse:min-h-11" onclick={oninstall} title="{verb} the chosen skills ({installKeys})" data-testid="skill-add-install">
      {verb} {selectedCount}<span class="opacity-70 @max-[26rem]/skill-page:hidden pointer-coarse:hidden" aria-hidden="true">{installKeys}</span>
    </Button>
  {/if}
</div>

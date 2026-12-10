<script lang="ts">
  import { Check, CircleCheck, CircleDashed, CircleX } from "@lucide/svelte";
  import type { RemoteSkill } from "@solus/contracts/types";
  import { Checkbox } from "../../ui/checkbox";
  import DotMatrix from "../../ui/DotMatrix.svelte";
  import { skillRowDetail, type SkillAddVerb, type SkillRowState } from "./lib/skill-add-steps";
  import { skillOwner } from "@solus/client-core/skill-reader-notice";

  interface Props {
    skill: RemoteSkill;
    verb: SkillAddVerb;
    isBrowsing: boolean;
    isOpen: boolean;
    isChosen: boolean;
    isPresent: boolean;
    isInstallRow: boolean;
    installState: SkillRowState | undefined;
    installError: string | undefined;
    installStage: string | null;
    onopen: () => void;
    ontoggle: (isChosen: boolean) => void;
  }

  let { skill, verb, isBrowsing, isOpen, isChosen, isPresent, isInstallRow, installState, installError, installStage, onopen, ontoggle }: Props = $props();

  const presentLabel = $derived(verb === "Install" ? "Installed" : "In your profile");

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== " " || isInstallRow || isPresent) return;
    event.preventDefault();
    ontoggle(!isChosen);
  }
</script>

<li
  class={[
    "group relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center",
    isBrowsing ? "gap-x-4 gap-y-0.5 py-3" : "min-h-10 gap-x-3 rounded-lg px-2.5 py-1.5 transition-colors duration-100 hover:bg-(--wash-1) pointer-coarse:min-h-12",
    isOpen && "@min-[44rem]/skill-page:bg-(--wash-2)",
  ]}
  data-testid={isInstallRow ? "skill-install-row" : "skill-row"}
  data-state={installState}
>
  <span class="relative z-1 col-start-1 row-start-1 flex size-4 items-center justify-center self-center row-span-2">
    {#if isInstallRow}
      <span class="flex" role="img" aria-label={installState === "working" ? "Working" : installState === "done" ? "Done" : installState === "failed" ? "Failed" : "Waiting"}>
        {#if installState === "working"}
          <span class="text-(--solus-status-working)"><DotMatrix mark="working" /></span>
        {:else if installState === "done"}
          <CircleCheck size={16} strokeWidth={2.25} class="text-(--solus-status-complete)" />
        {:else if installState === "failed"}
          <CircleX size={16} strokeWidth={2.25} class="text-(--solus-status-error)" />
        {:else}
          <CircleDashed size={16} strokeWidth={2.25} class="text-muted-foreground" />
        {/if}
      </span>
    {:else if isPresent}
      <span class="flex" data-testid="skill-present"><Check size={15} class="text-(--solus-text-tertiary)" aria-label={presentLabel} /></span>
    {:else}
      <Checkbox checked={isChosen} tabindex={-1} onCheckedChange={(value) => ontoggle(value === true)} aria-label="Choose {skill.name}" />
    {/if}
  </span>
  <button
    type="button"
    class={["col-start-2 row-start-1 min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left leading-5 outline-none after:absolute after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
      isBrowsing ? "text-sm font-medium! text-foreground after:-inset-x-2 after:inset-y-1" : ["text-workspace-chrome after:inset-0", isOpen ? "text-foreground" : "text-(--solus-text-secondary) group-hover:text-foreground"]]}
    data-skill-open={skill.id}
    aria-current={isOpen ? "true" : undefined}
    title={skill.name}
    onclick={onopen}
    {onkeydown}
  >{skill.name}</button>
  <span class={["col-start-2 row-start-2 min-w-0 truncate", isBrowsing ? "text-[13px] leading-[1.45] text-muted-foreground" : "text-chrome-dense leading-4 text-(--solus-text-tertiary)"]}>
    {#if isInstallRow}
      <span class={[installState === "failed" && "text-(--solus-status-error)"]}>{installState === "failed" ? (verb === "Install" ? "Not installed" : "Not added") : skillRowDetail(skill, installState, verb, installError, installStage)}</span>
    {:else if skill.description}
      {#if isPresent}{presentLabel} · {/if}{skill.description}
    {:else}
      <span class="@max-[20rem]/skills:hidden">{skill.repo}</span><span class="@min-[20rem]/skills:hidden">{skillOwner(skill)}</span>{#if isPresent}{" "}· {presentLabel}{:else if skill.installs}<span class="@min-[20rem]/skills:hidden">{" "}· {skill.installs} installs</span>{/if}
    {/if}
  </span>
  {#if skill.installs && !isInstallRow}
    <span class="col-start-3 row-span-2 row-start-1 text-right text-chrome-dense leading-5 text-muted-foreground tabular-nums @max-[20rem]/skills:hidden">{skill.installs}</span>
  {/if}
</li>

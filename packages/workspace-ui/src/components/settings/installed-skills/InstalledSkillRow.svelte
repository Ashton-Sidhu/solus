<script lang="ts">
  import { ChevronRight, Trash2 } from "@lucide/svelte";
  import type { InstalledSkill } from "@solus/contracts/skill-types";
  import { Button } from "../../ui/button";

  interface Props {
    skill: InstalledSkill;
    isBrowsing: boolean;
    isOpen: boolean;
    isRemoving: boolean;
    isDisabled: boolean;
    error: string | undefined;
    onopen: () => void;
    onremove: (anchor: HTMLElement) => void;
  }
  let { skill, isBrowsing, isOpen, isRemoving, isDisabled, error, onopen, onremove }: Props = $props();
</script>

<li
  class={[
    "group relative flex items-center gap-2",
    isBrowsing ? "py-3" : "min-h-10 rounded-lg px-2.5 py-1.5 transition-colors duration-100 hover:bg-(--wash-1) pointer-coarse:min-h-12",
    isOpen && "@min-[44rem]/skill-page:bg-(--wash-2)",
  ]}
  data-testid="global-skill-row"
>
  <div class={["flex min-w-0 flex-1 flex-col", isBrowsing && "gap-0.5"]}>
    <button
      type="button"
      class={["min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left leading-5 outline-none after:absolute after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
        isBrowsing ? "text-sm font-medium! text-foreground after:-inset-x-2 after:inset-y-1" : ["text-workspace-chrome after:inset-0", isOpen ? "text-foreground" : "text-(--solus-text-secondary) group-hover:text-foreground"]]}
      data-skill-open={skill.path}
      aria-current={isOpen ? "true" : undefined}
      title={skill.path}
      onclick={onopen}
    >{skill.name}</button>
    <span class={["min-w-0 truncate text-muted-foreground", isBrowsing ? "text-[13px] leading-[1.45]" : "text-chrome-dense leading-4 text-(--solus-text-tertiary)"]}>
      {#if isRemoving}Removing…{:else if error}<span class="text-(--solus-status-error)" role="alert" title={error}>{error}</span>{:else}{skill.source ?? "Local"}{/if}
    </span>
  </div>
  {#if isBrowsing}
    <Button
      variant="ghost"
      size="icon-sm"
      class="relative z-1 text-muted-foreground hover:text-destructive pointer-coarse:tap-area"
      disabled={isDisabled}
      title="Remove"
      aria-label="Remove {skill.name}"
      onclick={(event) => onremove(event.currentTarget)}
    >
      <Trash2 size={14} />
    </Button>
    <ChevronRight size={14} class="shrink-0 text-muted-foreground transition-colors duration-100 group-hover:text-foreground" aria-hidden="true" />
  {/if}
</li>

<script lang="ts">
  import { WandSparkles as AutomaticIcon } from "@lucide/svelte";
  import {
    CODEBASE_COLORS,
    codebaseIconText,
    codebaseNameColor,
    parseCodebaseIcon,
    withCodebaseBadge,
    type CodebaseBadge,
  } from "@solus/contracts/codebase-badge";
  import { projectInitials } from "@solus/contracts/project-badge";
  import { CODEBASE_BADGE_STYLES } from "../../lib/codebase-badge-styles";
  import { Input } from "../ui/input";

  interface Props {
    name: string;
    badge: CodebaseBadge | undefined;
    onChange: (badge: CodebaseBadge | undefined) => void;
    disabled?: boolean;
  }
  let { name, badge, onChange, disabled = false }: Props = $props();

  const fieldId = $props.id();
  let iconDraft = $state<string | null>(null);
  const iconText = $derived(iconDraft ?? codebaseIconText(badge?.icon));
  const typedIcon = $derived(parseCodebaseIcon(iconText));
  const isIconInvalid = $derived(typedIcon === "invalid");
  const chosenColor = $derived(badge?.color ?? null);
  const nameColor = $derived(codebaseNameColor(name));

  function typeIcon(next: string) {
    iconDraft = next;
    const icon = parseCodebaseIcon(next);
    if (icon !== "invalid") onChange(withCodebaseBadge(badge, { icon }));
  }

  function settleIcon() {
    if (!isIconInvalid) iconDraft = null;
  }
</script>

<div class="flex flex-col gap-1.5 text-workspace-chrome">
  <div class="flex items-start gap-3">
    <Input
      id="{fieldId}-icon"
      bind:value={() => iconText, typeIcon}
      class="h-8 w-14 shrink-0 text-center"
      aria-label="Icon"
      aria-invalid={isIconInvalid}
      aria-describedby={isIconInvalid ? `${fieldId}-icon-note` : undefined}
      title="Icon: one or two letters, or one emoji"
      placeholder={projectInitials(name) || "AB"}
      maxlength={32}
      {disabled}
      onblur={settleIcon}
    />
    <div class="grid grid-cols-[repeat(10,1.25rem)] gap-1.5 pt-1.5" role="radiogroup" aria-label="Colour">
      <button
        type="button"
        role="radio"
        aria-checked={chosenColor === null}
        aria-label="Automatic colour"
        title="Automatic: a colour from the name"
        {disabled}
        class="flex size-5 cursor-pointer items-center justify-center rounded-full border-0 text-white ring-offset-2 ring-offset-(--solus-popover-bg) transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-checked:ring-2 aria-checked:ring-(--solus-text-tertiary) {CODEBASE_BADGE_STYLES[nameColor].swatch}"
        onclick={() => onChange(withCodebaseBadge(badge, { color: null }))}
      >
        <AutomaticIcon size={11} strokeWidth={2.5} aria-hidden="true" />
      </button>
      {#each CODEBASE_COLORS as color (color)}
        <button
          type="button"
          role="radio"
          aria-checked={chosenColor === color}
          aria-label={color}
          title={color}
          {disabled}
          class="size-5 cursor-pointer rounded-full border-0 ring-offset-2 ring-offset-(--solus-popover-bg) transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-checked:ring-2 aria-checked:ring-(--solus-text-tertiary) {CODEBASE_BADGE_STYLES[color].swatch}"
          onclick={() => onChange(withCodebaseBadge(badge, { color }))}
        ></button>
      {/each}
    </div>
  </div>
  {#if isIconInvalid}
    <p id="{fieldId}-icon-note" class="m-0 text-xs text-destructive" role="alert">Type one or two letters, or one emoji.</p>
  {/if}
</div>

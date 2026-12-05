<script lang="ts">
  import { Check as CheckIcon } from "@lucide/svelte";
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

<div class="flex flex-col gap-3 text-workspace-chrome">
  <div class="flex items-center gap-3">
    <label for="{fieldId}-icon" class="w-16 shrink-0 text-muted-foreground">Icon</label>
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <Input
        id="{fieldId}-icon"
        bind:value={() => iconText, typeIcon}
        class="h-8 w-28"
        aria-invalid={isIconInvalid}
        aria-describedby="{fieldId}-icon-note"
        placeholder={projectInitials(name) || "AB"}
        maxlength={32}
        {disabled}
        onblur={settleIcon}
      />
      <p id="{fieldId}-icon-note" class="m-0 text-xs {isIconInvalid ? 'text-destructive' : 'text-muted-foreground'}" role={isIconInvalid ? "alert" : undefined}>
        {isIconInvalid ? "Type one or two letters, or one emoji." : "One or two letters, or one emoji. Empty uses the initials of the name."}
      </p>
    </div>
  </div>
  <div class="flex items-start gap-3">
    <span id="{fieldId}-colour" class="w-16 shrink-0 pt-1.5 text-muted-foreground">Colour</span>
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="radiogroup" aria-labelledby="{fieldId}-colour">
      <button
        type="button"
        role="radio"
        aria-checked={chosenColor === null}
        {disabled}
        class="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-foreground transition-colors hover:bg-[var(--wash-2)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-checked:font-medium"
        onclick={() => onChange(withCodebaseBadge(badge, { color: null }))}
      >
        <span class="size-3.5 rounded-full {CODEBASE_BADGE_STYLES[nameColor].swatch}" aria-hidden="true"></span>
        Automatic
        {#if chosenColor === null}<CheckIcon size={14} class="text-muted-foreground" aria-hidden="true" />{/if}
      </button>
      {#each CODEBASE_COLORS as color (color)}
        <button
          type="button"
          role="radio"
          aria-checked={chosenColor === color}
          aria-label={color}
          title={color}
          {disabled}
          class="flex size-6 cursor-pointer items-center justify-center rounded-full border-0 text-white transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring motion-reduce:transition-none {CODEBASE_BADGE_STYLES[color].swatch}"
          onclick={() => onChange(withCodebaseBadge(badge, { color }))}
        >
          {#if chosenColor === color}<CheckIcon size={13} strokeWidth={3} aria-hidden="true" />{/if}
        </button>
      {/each}
    </div>
  </div>
</div>

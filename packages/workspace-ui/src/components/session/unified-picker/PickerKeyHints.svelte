<script lang="ts">
  import { comboHint } from "../../../lib/keybindings/manifest";
  import Kbd from "../../ui/Kbd.svelte";

  interface Props {
    hasRowActions: boolean;
    hasProjects: boolean;
    openLabel: string;
    onOpenInBrowser?: () => void;
  }
  let { hasRowActions, hasProjects, openLabel, onOpenInBrowser }: Props = $props();
</script>

{#snippet hint(label: string, keys: string[])}
  <span class="flex shrink-0 items-center gap-1.5 whitespace-nowrap pointer-coarse:hidden" data-testid="picker-key-hint">
    <span>{label}</span>
    {#each keys as key (key)}
      <Kbd variant="keycap">{key}</Kbd>
    {/each}
  </span>
{/snippet}

{@render hint("Change type", ["←", "→"])}
{@render hint("Options", [comboHint("task-picker.search-options")])}
{#if hasProjects}
  {@render hint("Project", [comboHint("task-picker.choose-project")])}
{/if}
{#if hasRowActions}
  {@render hint("Actions", [comboHint("task-picker.row-actions")])}
{/if}
{#if openLabel}
  {@render hint(openLabel, ["↵"])}
{/if}
{#if onOpenInBrowser}
  <button
    type="button"
    class="-mx-1.5 flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 whitespace-nowrap transition-colors duration-100 hover:bg-[var(--wash-1)] hover:text-foreground"
    onclick={onOpenInBrowser}
    data-testid="picker-key-hint"
  >
    <span>Open in browser</span>
    <span class="contents pointer-coarse:hidden"><Kbd variant="keycap">{comboHint("task-picker.open-in-browser")}</Kbd></span>
  </button>
{/if}

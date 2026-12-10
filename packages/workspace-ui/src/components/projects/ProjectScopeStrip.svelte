<script lang="ts">
  import type { ProjectScope } from "../../contexts/projects/project-items";

  interface Props {
    scopes: { id: ProjectScope; label: string; count: number }[];
    scope: ProjectScope;
    onSelect: (scope: ProjectScope) => void;
  }
  let { scopes, scope, onSelect }: Props = $props();
</script>

<div
  class="-m-0.5 flex min-w-0 items-center gap-1 overflow-x-auto p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:h-0"
  role="group"
  aria-label="Which projects"
>
  {#each scopes as shown (shown.id)}
    <button
      type="button"
      aria-pressed={scope === shown.id}
      onclick={() => onSelect(shown.id)}
      class="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border-0 px-2.5 text-workspace-chrome transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:h-9 {scope === shown.id
        ? 'bg-[var(--wash-3)] text-foreground'
        : 'bg-transparent text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground'}"
    >
      <span class="truncate">{shown.label}</span>
      <span class="shrink-0 text-xs tabular-nums opacity-70">{shown.count}</span>
    </button>
  {/each}
</div>

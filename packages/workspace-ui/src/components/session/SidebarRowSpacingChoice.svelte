<script lang="ts">
  /**
   * Row spacing, as two cards that sketch three rows of three lines each:
   * the default space, or a compact row with less space above, below, and
   * between its lines. A radio group: the arrow keys move between the cards
   * and choose.
   */
  interface Props {
    compact: boolean;
    onChange: (compact: boolean) => void;
  }

  let { compact, onChange }: Props = $props();

  const choices = [
    { compact: false, label: "Comfortable", detail: "The default space" },
    { compact: true, label: "Compact", detail: "Less space in each row" },
  ] as const;
  // The lines of each sketched row, by width in percent.
  const sketchRows = [[45, 75, 55], [50, 70, 40], [40, 80, 50]] as const;

  let groupEl = $state<HTMLElement | null>(null);

  function onKeydown(event: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    onChange(!compact);
    groupEl?.querySelector<HTMLElement>(`[data-compact="${!compact}"]`)?.focus();
  }
</script>

<section class="flex flex-col gap-3" aria-labelledby="sidebar-row-spacing-label">
  <h3 id="sidebar-row-spacing-label" class="text-workspace-chrome font-semibold text-foreground">Row spacing</h3>
  <div
    bind:this={groupEl}
    role="radiogroup"
    aria-labelledby="sidebar-row-spacing-label"
    tabindex="-1"
    class="grid grid-cols-2 gap-3 @max-[40rem]:grid-cols-1"
    onkeydown={onKeydown}
  >
    {#each choices as choice (choice.label)}
      {@const isChosen = choice.compact === compact}
      <button
        type="button"
        role="radio"
        aria-checked={isChosen}
        tabindex={isChosen ? 0 : -1}
        data-compact={choice.compact}
        class="flex min-w-0 cursor-pointer items-center gap-3.5 overflow-hidden rounded-xl p-3 pr-3.5 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring {isChosen
          ? 'border-[1.5px] border-primary bg-[color-mix(in_oklch,var(--primary)_9%,var(--background))]'
          : 'border border-border hover:bg-[color-mix(in_oklch,var(--foreground)_3%,transparent)]'}"
        onclick={() => onChange(choice.compact)}
      >
        <span class="flex w-16 shrink-0 flex-col rounded-lg border border-border bg-background p-1.5 {choice.compact ? 'gap-0.5' : 'gap-1'}" aria-hidden="true">
          {#each sketchRows as row, rowIndex (rowIndex)}
            <span class="flex flex-col rounded-sm border border-border px-[5px] {choice.compact ? 'gap-[2px] py-[3px]' : 'gap-[3px] py-1'}">
              {#each row as width, lineIndex (lineIndex)}
                <span
                  class="h-0.5 rounded-full {lineIndex === 1
                    ? 'bg-[color-mix(in_oklch,var(--foreground)_30%,transparent)]'
                    : 'bg-[color-mix(in_oklch,var(--foreground)_16%,transparent)]'}"
                  style="width: {width}%"
                ></span>
              {/each}
            </span>
          {/each}
        </span>
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="truncate text-workspace-chrome font-medium text-foreground">{choice.label}</span>
          <span class="truncate text-[13px] leading-[1.125rem] text-(--solus-text-secondary)">{choice.detail}</span>
        </span>
      </button>
    {/each}
  </div>
</section>

<script lang="ts">
  /**
   * Row height, as two cards that sketch what each choice does to a list:
   * rows that fit what each session shows, or rows that all keep their lines.
   * A radio group: the arrow keys move between the cards and choose.
   */
  interface Props {
    sameHeight: boolean;
    onChange: (sameHeight: boolean) => void;
  }

  let { sameHeight, onChange }: Props = $props();

  // Each card's sketch: the lines of three rows, by width in percent. 0 is a
  // line kept empty.
  const choices = [
    { sameHeight: false, label: "Fit each session", detail: "Empty lines fold away", rows: [[70, 45], [80], [60, 50]] },
    { sameHeight: true, label: "Same height", detail: "Every row keeps its lines", rows: [[70, 45], [80, 0], [60, 50]] },
  ] as const;

  let groupEl = $state<HTMLElement | null>(null);

  function onKeydown(event: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    onChange(!sameHeight);
    groupEl?.querySelector<HTMLElement>(`[data-same-height="${!sameHeight}"]`)?.focus();
  }
</script>

<section class="flex flex-col gap-3" aria-labelledby="sidebar-row-height-label">
  <h3 id="sidebar-row-height-label" class="text-workspace-chrome font-semibold text-foreground">Row height</h3>
  <div
    bind:this={groupEl}
    role="radiogroup"
    aria-labelledby="sidebar-row-height-label"
    tabindex="-1"
    class="grid grid-cols-2 gap-3 @max-[40rem]:grid-cols-1"
    onkeydown={onKeydown}
  >
    {#each choices as choice (choice.label)}
      {@const isChosen = choice.sameHeight === sameHeight}
      <button
        type="button"
        role="radio"
        aria-checked={isChosen}
        tabindex={isChosen ? 0 : -1}
        data-same-height={choice.sameHeight}
        class="flex min-w-0 cursor-pointer items-center gap-3.5 overflow-hidden rounded-xl p-3 pr-3.5 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring {isChosen
          ? 'border-[1.5px] border-primary bg-[color-mix(in_oklch,var(--primary)_9%,var(--background))]'
          : 'border border-border hover:bg-[color-mix(in_oklch,var(--foreground)_3%,transparent)]'}"
        onclick={() => onChange(choice.sameHeight)}
      >
        <span class="flex w-16 shrink-0 flex-col gap-1 rounded-lg border border-border bg-background p-1.5" aria-hidden="true">
          {#each choice.rows as row, rowIndex (rowIndex)}
            <span class="flex flex-col gap-[3px] rounded-sm border border-border px-[5px] py-1">
              {#each row as width, lineIndex (lineIndex)}
                <span
                  class="h-0.5 rounded-full {width === 0
                    ? 'bg-transparent'
                    : lineIndex === 0
                      ? 'bg-[color-mix(in_oklch,var(--foreground)_30%,transparent)]'
                      : 'bg-[color-mix(in_oklch,var(--foreground)_16%,transparent)]'}"
                  style="width: {width || 50}%"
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

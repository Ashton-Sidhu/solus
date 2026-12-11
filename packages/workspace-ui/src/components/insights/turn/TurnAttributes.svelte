<script lang="ts">
  import { ChevronRight as OpenIcon } from "@lucide/svelte";
  import CopyButton from "../../ui/CopyButton.svelte";
  import { attributeRowsAsText, type TurnAttributeRows } from "../lib/attribute-rows";
  import AttributeList from "./AttributeList.svelte";

  interface Props {
    attributes: TurnAttributeRows;
    onOpenTask: (taskId: string) => void;
    hasHeader?: boolean;
  }

  let { attributes, onOpenTask, hasHeader = true }: Props = $props();

  let openSections = $state<string[]>([]);

  function toggle(label: string): void {
    openSections = openSections.includes(label) ? openSections.filter((open) => open !== label) : [...openSections, label];
  }

  function allText(): string {
    return attributeRowsAsText([...attributes.outcome, ...attributes.identity, ...attributes.more.flatMap((section) => section.rows)]);
  }
</script>

{#if hasHeader}
<header class="flex h-8 shrink-0 items-center gap-1.5 px-5">
  <h2 class="text-workspace-chrome font-semibold">Attributes</h2>
  <span class="text-insights-chrome tabular-nums text-muted-foreground">{attributes.count}</span>
  <span class="-mr-2 ml-auto"><CopyButton getText={allText} title="Copy the attributes" iconOnly refocusInput={false} /></span>
</header>
{/if}
<div class="min-h-0 flex-1 overflow-y-auto px-5 pt-1.5 pb-5" data-sb>
  <AttributeList rows={attributes.outcome} {onOpenTask} />
  <div class="my-2.5 h-px bg-(--hairline)"></div>
  <AttributeList rows={attributes.identity} {onOpenTask} />
  <div class="pt-2.5">
    {#each attributes.more as section (section.label)}
      {@const isOpen = openSections.includes(section.label)}
      <button
        type="button"
        class="flex h-7.5 w-full cursor-pointer items-center justify-between text-insights-table text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={isOpen}
        onclick={() => toggle(section.label)}
      >
        <span>{section.label}</span>
        <span class="flex items-center gap-2 tabular-nums">
          {section.rows.length}
          <OpenIcon class="size-3.5 transition-transform duration-150 motion-reduce:transition-none {isOpen ? 'rotate-90' : ''}" strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>
      {#if isOpen}
        <div class="pb-2.5"><AttributeList rows={section.rows} {onOpenTask} /></div>
      {/if}
    {/each}
  </div>
</div>

<script lang="ts" generics="Tab extends { id: string }">
  import type { Snippet } from "svelte";
  import * as Tabs from "./index";

  interface Props {
    label: string;
    tabs: readonly Tab[];
    value: Tab["id"];
    onSelect: (id: Tab["id"]) => void;
    children: Snippet<[Tab]>;
    actions?: Snippet;
    testId?: string;
  }

  let { label, tabs, value, onSelect, children, actions, testId }: Props = $props();

  function select(id: string) {
    const tab = tabs.find((entry) => entry.id === id);
    if (tab) onSelect(tab.id);
  }
</script>

<div class="no-drag flex items-center gap-4 shadow-[inset_0_-1px_0_var(--hairline-strong)] @max-[34rem]:gap-2">
  <Tabs.Root class="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:h-0" {value} onValueChange={select}>
    <Tabs.List variant="line" aria-label={label} class="h-10! gap-7 p-0 px-2.5 @max-[34rem]:gap-5 @max-[34rem]:px-1 pointer-coarse:h-11!">
      {#each tabs as tab (tab.id)}
        <Tabs.Trigger
          value={tab.id}
          data-tab={tab.id}
          data-testid={testId}
          class="h-full flex-none cursor-pointer gap-2 rounded-sm border-0 px-0 text-workspace-chrome text-muted-foreground hover:text-foreground after:bottom-0! focus-visible:outline-offset-[-2px] data-active:text-foreground [&_svg]:opacity-70 data-active:[&_svg]:opacity-100"
        >
          {@render children(tab)}
        </Tabs.Trigger>
      {/each}
    </Tabs.List>
  </Tabs.Root>
  {@render actions?.()}
</div>

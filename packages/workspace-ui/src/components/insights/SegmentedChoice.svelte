<script lang="ts" generics="Choice extends string">
  import * as Tabs from "../ui/tabs";

  let {
    choices,
    value,
    onChange,
    label,
  }: {
    choices: ReadonlyArray<{ id: Choice; label: string }>;
    value: Choice;
    onChange: (value: Choice) => void;
    label: string;
  } = $props();

  function change(next: string): void {
    const choice = choices.find((entry) => entry.id === next);
    if (choice) onChange(choice.id);
  }
</script>

<Tabs.Root {value} onValueChange={change}>
  <Tabs.List class="h-7! rounded-lg bg-[var(--wash-2)] p-0.5 pointer-coarse:h-10!" aria-label={label}>
    {#each choices as choice (choice.id)}
      <Tabs.Trigger
        value={choice.id}
        class="h-full cursor-pointer rounded-md border-0 px-2.5 text-insights-table font-normal text-muted-foreground data-active:bg-(--solus-tx-card-bg)! data-active:text-foreground data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!"
      >{choice.label}</Tabs.Trigger>
    {/each}
  </Tabs.List>
</Tabs.Root>

<script lang="ts">
  import { ChevronDown, Star } from "@lucide/svelte";
  import { automationViews, type AutomationView } from "@solus/client-core/automation-list";
  import * as DropdownMenu from "../ui/dropdown-menu";

  let { value = $bindable(), counts }: {
    value: AutomationView;
    counts: Record<AutomationView, number>;
  } = $props();

  let width = $state(0);
  const visible = $derived(automationViews.filter(item => {
    if (width >= 730) return true;
    if (item.value === "archived" || item.value === "active") return false;
    if (item.value === "paused") return width >= 575;
    if (item.value === "running") return width >= 475;
    if (item.value === "starred") return width >= 380;
    return item.value === "all" || width >= 270;
  }));
  const more = $derived(automationViews.filter(item => !visible.includes(item)));
  const current = $derived(more.find(item => item.value === value));
</script>

<nav bind:clientWidth={width} class="flex shrink-0 items-center gap-1 overflow-x-auto py-2 [scrollbar-width:none]" aria-label="Automation views">
  {#each visible as item (item.value)}
    <button
      type="button"
      class="flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-workspace-chrome {value === item.value ? 'bg-[var(--wash-3)] font-medium' : 'hover:bg-[var(--wash-1)]'}"
      aria-pressed={value === item.value}
      onclick={() => (value = item.value)}
    >
      {#if item.value === "starred"}<Star size={14} />{/if}
      {item.label}
      <span class="text-[13px] font-normal text-muted-foreground tabular-nums">{counts[item.value]}</span>
    </button>
  {/each}
  {#if more.length}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-workspace-chrome {current ? 'bg-[var(--wash-3)] font-medium' : 'hover:bg-[var(--wash-1)]'}"
          >
            {current?.label ?? "More"}
            {#if current}<span class="text-[13px] text-muted-foreground">{counts[current.value]}</span>{/if}
            <ChevronDown size={13} />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        {#each more as item (item.value)}
          <DropdownMenu.Item onSelect={() => (value = item.value)}>
            {item.label}
            <span class="ml-auto pl-4 text-muted-foreground tabular-nums">{counts[item.value]}</span>
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
</nav>

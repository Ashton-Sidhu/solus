<script lang="ts">
  import type { Snippet } from "svelte";
  import type { IssuePriority } from "@solus/contracts/task-types";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import { PRIORITY_META, PRIORITY_OPTIONS } from "../lib/tasks-api";

  interface Props {
    priority: IssuePriority | undefined;
    lock: string | null;
    onSelect: (priority: IssuePriority | null) => void;
    align?: "start" | "end";
    triggerClass: string;
    trigger: Snippet;
  }
  let {
    priority,
    lock,
    onSelect,
    align = "start",
    triggerClass,
    trigger,
  }: Props = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger disabled={lock !== null} title={lock ?? undefined} class={triggerClass}>
    {@render trigger()}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content {align} class="w-[182px]">
    {#each PRIORITY_OPTIONS as option (option)}
      <DropdownMenu.Item onSelect={() => onSelect(option)}>
        {PRIORITY_META[option].label}
        {#if option === priority}
          <span class="ml-auto text-primary" aria-hidden="true">✓</span>
        {/if}
      </DropdownMenu.Item>
    {/each}
    <DropdownMenu.Item onSelect={() => onSelect(null)}>
      No priority
      {#if !priority}
        <span class="ml-auto text-primary" aria-hidden="true">✓</span>
      {/if}
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>

<script lang="ts" generics="T">
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as Popover from "../ui/popover";
  import { Button } from "../ui/button";
  import { valueGroups, type PlacedValue } from "./lib/settings-scope";

  interface Props {
    settingLabel: string;
    placed: readonly PlacedValue<T>[];
    format: (value: T) => string;
    onApply: (value: T) => void;
    isEqual?: (a: T, b: T) => boolean;
    mayApply?: (value: T) => boolean;
    disabled?: boolean;
    label?: string;
    heading?: string;
  }

  let {
    settingLabel,
    placed,
    format,
    onApply,
    isEqual,
    mayApply = () => true,
    disabled = false,
    label = "Mixed",
    heading = "The servers have different values",
  }: Props = $props();

  const groups = $derived(valueGroups(placed, isEqual));
  let open = $state(false);

  function apply(value: T) {
    open = false;
    onApply(value);
  }
</script>

{#if groups.length > 1}
  <Popover.Root bind:open>
    <Popover.Trigger
      class="ml-1.5 inline-flex cursor-pointer items-center gap-0.5 rounded-full border border-border/60 px-1.5 align-baseline text-xs leading-4 font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground pointer-coarse:tap-area"
      aria-label="{settingLabel}: {label}. Show each value"
    >
      {label}<CaretDownIcon size={11} class="opacity-60" />
    </Popover.Trigger>
    <Popover.Content align="start" sideOffset={6} collisionPadding={8} class="w-[min(22rem,calc(100vw-2rem))] gap-1 p-1.5" aria-label="{settingLabel}: each value">
      <p class="px-2 pt-1 text-xs text-muted-foreground">{heading}</p>
      <ul class="max-h-72 overflow-y-auto">
        {#each groups as group, index (index)}
          <li class="flex items-center gap-3 rounded-md px-2 py-1.5">
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium break-words text-foreground">{format(group.value)}</p>
              <p class="text-xs break-words text-muted-foreground">{group.places.join(", ")}</p>
            </div>
            {#if mayApply(group.value)}
              <Button variant="outline" size="xs" class="pointer-coarse:min-h-11" {disabled} aria-label="Apply {format(group.value)} to all" onclick={() => apply(group.value)}>Apply to all</Button>
            {/if}
          </li>
        {/each}
      </ul>
    </Popover.Content>
  </Popover.Root>
{/if}

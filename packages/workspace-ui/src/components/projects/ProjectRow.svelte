<script lang="ts">
  import type { Snippet } from "svelte";
  import { Ellipsis as MenuIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";

  interface Props {
    name: string;
    note?: string | null;
    isProblem?: boolean;
    title?: string;
    icon: Snippet;
    action?: Snippet;
    menu?: Snippet;
    onOpen?: () => void;
  }
  let { name, note = null, isProblem = false, title, icon, action, menu, onOpen }: Props = $props();
</script>

{#snippet content()}
  <span class="inline-flex size-5 shrink-0 items-center justify-center" aria-hidden="true">{@render icon()}</span>
  <span class="min-w-0 flex-1 truncate text-workspace-chrome font-medium text-foreground">{name}</span>
  {#if note}<span class="max-w-[60%] min-w-0 shrink-0 truncate text-[length:calc(var(--text-workspace-chrome)-1px)] {isProblem ? 'text-(--warning)' : 'text-muted-foreground'}">{note}</span>{/if}
{/snippet}

<div class="-mx-2 flex min-w-0 items-center rounded-lg">
  {#if onOpen}
    <button
      type="button"
      class="flex min-h-9.5 min-w-0 flex-1 cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg border-0 bg-transparent px-2 text-left hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      title={title ?? name}
      onclick={onOpen}
    >
      {@render content()}
    </button>
    {#if action}<div class="flex shrink-0 items-center px-1">{@render action()}</div>{/if}
    {#if menu}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:tap-area" aria-label="More actions for {name}" title="More actions">
              <MenuIcon size={16} aria-hidden="true" />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="bottom" align="end" sideOffset={4} class="w-[min(15rem,calc(100vw-2rem))]">
          {@render menu()}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  {:else if menu}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        class="flex min-h-9.5 min-w-0 flex-1 cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg border-0 bg-transparent px-2 text-left hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-expanded:bg-[var(--wash-1)] pointer-coarse:min-h-11"
        title={title ?? name}
      >
        {@render content()}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" sideOffset={4} class="w-[min(15rem,calc(100vw-2rem))]">
        {@render menu()}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {:else}
    <div class="flex min-h-9.5 min-w-0 flex-1 items-center gap-2.5 overflow-hidden px-2 pointer-coarse:min-h-11" title={title ?? name}>
      {@render content()}
    </div>
  {/if}
  {#if action && !onOpen}<div class="flex shrink-0 items-center pr-2 pl-1">{@render action()}</div>{/if}
</div>

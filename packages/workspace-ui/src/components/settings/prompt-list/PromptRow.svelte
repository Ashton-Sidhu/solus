<script lang="ts">
  import type { Snippet } from "svelte";
  import { Ellipsis as MoreIcon } from "@lucide/svelte";
  import type { WorkerModelSelection } from "@solus/contracts/settings";
  import { providerMark } from "../../insights/lib/provider";
  import { Button } from "../../ui/button";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import ProviderMark from "../../ui/ProviderMark.svelte";
  import { runsOnLabel } from "./lib/prompt-entries";

  interface Props {
    id: string;
    name: string;
    prompt: string;
    runsOn?: WorkerModelSelection;
    icon?: Snippet;
    isUnsaved: boolean;
    menu: Snippet;
    onEdit: () => void;
    onkeydown?: (event: KeyboardEvent) => void;
  }
  let { id, name, prompt, runsOn, icon, isUnsaved, menu, onEdit, onkeydown }: Props = $props();
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex min-h-14.5 min-w-0 items-center gap-3 py-2 pr-2.5 pl-4" data-testid="prompt-row" {onkeydown}>
  {#if icon}
    <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{@render icon()}</span>
  {/if}
  <div class="flex min-w-0 flex-1 flex-col gap-px">
    <span class="truncate text-sm font-medium text-foreground">{name}</span>
    <span class="truncate text-[13px] leading-[1.45] text-muted-foreground">
      {#if isUnsaved}<span class="text-(--solus-text-secondary)">Not saved ·&nbsp;</span>{/if}{#if runsOn}<span class="text-(--solus-text-secondary) @min-[34rem]/prompts:hidden">{runsOnLabel(runsOn)} ·&nbsp;</span>{/if}{prompt}
    </span>
  </div>
  {#if runsOn}
    <span class="hidden w-46 shrink-0 items-center gap-2 text-[13px] text-(--solus-text-secondary) @min-[34rem]/prompts:flex">
      <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
        <ProviderMark mark={providerMark(runsOn.provider)} size={14} transparent />
      </span>
      <span class="min-w-0 truncate">{runsOnLabel(runsOn)}</span>
    </span>
  {/if}
  <div class="flex shrink-0 items-center gap-1">
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" data-prompt-edit={id} aria-label="Edit {name}" onclick={onEdit}>Edit</Button>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="More actions for {name}">
            <MoreIcon aria-hidden="true" />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content side="bottom" align="end" class="w-46">
        {@render menu()}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
</div>

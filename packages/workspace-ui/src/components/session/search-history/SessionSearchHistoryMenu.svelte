<script lang="ts">
  import { onMount, tick } from "svelte";
  import { History } from "@lucide/svelte";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import { sessionSearchHistory } from "./lib/search-history.store.svelte";

  interface Props {
    input: HTMLInputElement | null;
    open?: boolean;
    onRecall: (query: string) => void;
  }

  let { input, open = $bindable(false), onRecall }: Props = $props();

  onMount(sessionSearchHistory.refresh);
</script>

<svelte:window onstorage={sessionSearchHistory.onStorage} />

{#if sessionSearchHistory.queries.length > 0}
  <DropdownMenu.Root bind:open>
    <DropdownMenu.Trigger
      data-search-history
      aria-label="Recent searches"
      aria-keyshortcuts="Alt+H"
      title="Recent searches (Alt+H)"
      class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground pointer-coarse:size-10"
    >
      <History size={16} />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      align="end"
      class="z-[10030] w-64 max-w-[calc(100vw-2rem)] text-workspace-chrome"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        input?.focus();
      }}
    >
      <DropdownMenu.GroupHeading>Recent searches</DropdownMenu.GroupHeading>
      {#each sessionSearchHistory.queries as query (query)}
        <DropdownMenu.Item onSelect={() => onRecall(query)} textValue={query}>
          <span class="truncate">{query}</span>
        </DropdownMenu.Item>
      {/each}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => {
        onRecall("");
        open = false;
        sessionSearchHistory.clear();
        void tick().then(() => input?.focus());
      }}>
        Clear search history
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}

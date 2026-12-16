<script lang="ts">
  import { LINKED_PR_SORTS } from "@solus/client-core/linked-pr-sort";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { linkedPrSortLabels } from "./lib/pull-requests-menu";

  let { onSelect }: { onSelect?: () => void } = $props();
</script>

<DropdownMenu.RadioGroup value={sessionPullRequestsStore.sort}>
  {#each LINKED_PR_SORTS as sort (sort)}
    <DropdownMenu.RadioItem
      value={sort}
      closeOnSelect={!onSelect}
      onSelect={() => {
        sessionPullRequestsStore.setSort(sort);
        onSelect?.();
      }}
    >
      {linkedPrSortLabels[sort]}
    </DropdownMenu.RadioItem>
  {/each}
</DropdownMenu.RadioGroup>

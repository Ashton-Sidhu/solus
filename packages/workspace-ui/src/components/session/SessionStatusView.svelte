<script lang="ts">
  import SidebarList, { type SidebarListShared } from "./SidebarList.svelte";
  import { buildSidebarListItems, type SidebarListInput } from "./lib/sidebar-list-items";

  interface Props {
    input: SidebarListInput;
    list: SidebarListShared;
  }
  let { input, list }: Props = $props();

  const items = $derived(buildSidebarListItems(input));
</script>

<SidebarList {...list} {items} />

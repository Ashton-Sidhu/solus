<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { ListGroup, VirtualList, LIST_GROUP_HEADER_HEIGHT, virtualGroupItems } from "../ui/list-page";
  import ProjectListRow from "./ProjectListRow.svelte";
  import {
    PROJECT_LIST_ROW_HEIGHT,
    type ProjectGroupSpec,
    type ProjectRowSpec,
  } from "./lib/project-rows";

  interface Props {
    groups: ProjectGroupSpec[];
    height: number;
    selectedId: string | null;
    onOpen: (projectId: string) => void;
    onContextMenu: (event: MouseEvent, projectId: string) => void;
    onDelete: (projectId: string) => void;
  }
  let { groups, height, selectedId, onOpen, onContextMenu, onDelete }: Props = $props();

  const collapsedGroups = new SvelteSet<string>();
  const items = $derived(
    virtualGroupItems<ProjectGroupSpec, ProjectRowSpec>(groups, (row) => row.key, (group) => !collapsedGroups.has(group.key)),
  );
  const activeKey = $derived(items.find((item) => item.kind === "row" && item.row.key === selectedId)?.key ?? null);

  function toggleGroup(key: string) {
    if (!collapsedGroups.delete(key)) collapsedGroups.add(key);
  }
</script>

<VirtualList
  {items}
  {height}
  itemSize={(index) => (items[index].kind === "header" ? LIST_GROUP_HEADER_HEIGHT : PROJECT_LIST_ROW_HEIGHT)}
  keyOf={(item) => item.key}
  {activeKey}
>
  {#snippet children(item, _index, style)}
    <div {style}>
      {#if item.kind === "header"}
        <ListGroup
          label={item.group.label}
          count={item.group.rows.length}
          open={!collapsedGroups.has(item.group.key)}
          onToggle={() => toggleGroup(item.group.key)}
        >
          {#snippet children()}{/snippet}
        </ListGroup>
      {:else}
        <ProjectListRow row={item.row} selected={item.row.key === selectedId} onSelect={() => onOpen(item.row.key)} onContextMenu={(event) => onContextMenu(event, item.row.key)} onDelete={() => onDelete(item.row.key)} />
      {/if}
    </div>
  {/snippet}
</VirtualList>

<script lang="ts">
  import { UserRound } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { MAX_ASSIGNEE_QUERY_LENGTH, supportsAssigneeSearch } from "@solus/contracts/task-sources";
  import type { IssueSourceState } from "@solus/contracts/task-types";
  import type { TaskViewFilters } from "@solus/contracts/task-views";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { searchAssigneeChoices, visibleAssigneeChoices } from "./lib/assignee-filter";

  type Choice = NonNullable<TaskViewFilters["assignee"]>;
  let { host, sources, known, selected, select }: {
    host: string | null | undefined;
    sources: IssueSourceState[];
    known: Choice[];
    selected: Choice | null;
    select: (choice: Choice | null) => void;
  } = $props();
  let open = $state(false);
  let query = $state("");
  let found = $state<Choice[]>([]);
  let pending = $state(false);
  let failed = $state(false);
  let input: HTMLInputElement;
  let list: HTMLDivElement;
  const visible = $derived(visibleAssigneeChoices(known, query, found));

  $effect(() => {
    const serverId = host;
    const targets = sources.map(({ source }) => source).filter(supportsAssigneeSearch);
    const text = query.trim();
    found = [];
    failed = false;
    pending = false;
    if (!open || !serverId || !text || !targets.length) return;
    pending = true;
    return searchAssigneeChoices(serverConnections.apiFor(serverId), targets, text, (choices, error) => {
      found = choices;
      failed = error;
      pending = false;
    });
  });

  function searchKey(event: KeyboardEvent) {
    if (event.key === "Escape" || event.key === "Tab") return;
    event.stopPropagation();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      list.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus();
    }
    if (event.key === "Enter" && visible[0]) { select(visible[0]); query = ""; open = false; }
  }
</script>

<DropdownMenu.Sub bind:open onOpenChange={(next) => { if (!next) query = ""; }}>
  <DropdownMenu.SubTrigger>
    <UserRound size={14} class="shrink-0 text-muted-foreground" />
    <span class="flex-1">Assignee</span>
    <span class="truncate text-muted-foreground">{selected?.label ?? "All"}</span>
  </DropdownMenu.SubTrigger>
  <DropdownMenu.SubContent onOpenAutoFocus={(event) => { event.preventDefault(); input?.focus(); }} class="flex max-h-96 w-72 flex-col p-2">
    <input bind:this={input} bind:value={query} maxlength={MAX_ASSIGNEE_QUERY_LENGTH} onkeydown={searchKey} aria-label="Search people" placeholder="Search people" class="mx-2 mb-2 border-b border-border py-1 text-menu" />
    <div bind:this={list} class="min-h-0 overflow-y-auto">
      <DropdownMenu.RadioGroup value={selected?.key ?? ""} onValueChange={(key) => select(visible.find((person) => person.key === key) ?? null)}>
        <DropdownMenu.RadioItem value="">All assignees</DropdownMenu.RadioItem>
        {#each visible as person (person.key)}
          <DropdownMenu.RadioItem onpointermove={(event) => event.preventDefault()} value={person.key}>{person.label}</DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
      {#if !visible.length}
        <p class="px-2 py-1 text-menu text-muted-foreground">{pending ? "Searching…" : failed ? "The people could not be read." : "No matching people"}</p>
      {/if}
    </div>
  </DropdownMenu.SubContent>
</DropdownMenu.Sub>

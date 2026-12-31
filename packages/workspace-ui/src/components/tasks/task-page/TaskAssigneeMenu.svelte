<script lang="ts">
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import { MAX_ASSIGNEE_QUERY_LENGTH } from "@solus/contracts/task-sources";
  import { assigneeKey, type IssueAssigneeCandidate } from "@solus/contracts/task-types";
  import { Check as CheckIcon, User as UserIcon } from "@lucide/svelte";
  import * as Command from "../../ui/command";
  import { ListAvatar, personFrom } from "../../ui/list-page";
  import { MenuSearch } from "../../ui/menu";
  import * as Popover from "../../ui/popover";

  interface Props {
    assignee?: string;
    assignees?: IssueAssigneeCandidate[];
    onSelectMany?: (keys: string[]) => void;
    assigneeAvatarUrl?: string;
    candidates: IssueAssigneeCandidate[];
    loading: boolean;
    error: string | null;
    lock: string | null;
    align?: "start" | "end";
    triggerClass: string;
    onOpen: () => void;
    onSearch?: (query: string) => Promise<IssueAssigneeCandidate[]>;
    onSelect: (assignee: string | null) => void;
  }

  let {
    assignee,
    assignees = [],
    onSelectMany,
    assigneeAvatarUrl,
    candidates,
    loading,
    error,
    lock,
    align = "end",
    triggerClass,
    onOpen,
    onSearch,
    onSelect,
  }: Props = $props();

  let open = $state(false);
  let query = $state("");
  let found = $state<IssueAssigneeCandidate[]>([]);
  let searching = $state(false);
  let searchError = $state<string | null>(null);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const assignedKeys = $derived(assignees.map(assigneeKey));
  const visibleCandidates = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return candidates;
    const matches = candidates.filter((candidate) => candidate.login.toLowerCase().includes(needle));
    return [...new Map([...matches, ...found].map((person) => [assigneeKey(person), person])).values()];
  });
  const problem = $derived(query.trim() && onSearch ? searchError : error);

  function setQuery(next: string): void {
    if (next === query) return;
    query = next;
    clearTimeout(searchTimer);
    found = [];
    searchError = null;
    const text = next.trim().slice(0, MAX_ASSIGNEE_QUERY_LENGTH);
    searching = !!onSearch && !!text;
    if (searching) searchTimer = setTimeout(() => void search(next, text), 250);
  }

  async function search(typed: string, text: string): Promise<void> {
    try {
      const people = (await onSearch?.(text)) ?? [];
      if (query === typed) found = people;
    } catch (cause) {
      if (query === typed) searchError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (query === typed) searching = false;
    }
  }

  function handleOpenChange(next: boolean): void {
    open = next;
    if (next) onOpen();
    else setQuery("");
  }

  function select(next: string | null): void {
    if (onSelectMany) {
      onSelectMany(next === null ? [] : assignedKeys.includes(next) ? assignedKeys.filter((key) => key !== next) : [...assignedKeys, next]);
    } else {
      open = false;
      setQuery("");
      if (next === null || !assignedKeys.includes(next)) onSelect(next);
    }
  }
</script>

<Popover.Root bind:open onOpenChange={handleOpenChange}>
  <Popover.Trigger disabled={lock !== null} title={lock ?? undefined} class={triggerClass}>
    {#if assignee}
      <ListAvatar person={personFrom(assignee, undefined, assigneeAvatarUrl)} size={20} />
      <span class="min-w-0 truncate">{assignees.length > 1 ? `${assignee} +${assignees.length - 1}` : assignee}</span>
    {:else}
      <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--wash-3)] text-muted-foreground">
        <UserIcon size={12} aria-hidden="true" />
      </span>
      <span class="text-muted-foreground">Unassigned</span>
    {/if}
  </Popover.Trigger>

  <Popover.Content
    data-solus-ui
    side="bottom"
    {align}
    sideOffset={6}
    collisionPadding={8}
    class="menu-surface z-[10002] w-[min(15rem,calc(100vw-2rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 [&_.menu-row]:text-workspace-chrome [&_[data-slot=command-input]]:text-workspace-chrome"
    aria-label="Assign the issue"
  >
    <Command.Root shouldFilter={false}>
      <MenuSearch bind:value={() => query, setQuery} placeholder="Search people" />
      <Command.List
        class="max-h-[min(17.5rem,calc(var(--bits-popover-content-available-height,20rem)-3rem))] overflow-y-auto p-1.5"
      >
        {#if assignee && !query.trim()}
          <Command.Item value="unassigned" onSelect={() => select(null)}>
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--wash-3)] text-muted-foreground">
              <UserIcon size={12} aria-hidden="true" />
            </span>
            <span class="min-w-0 flex-1 truncate">Unassigned</span>
          </Command.Item>
          <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>
        {/if}

        {#each visibleCandidates as candidate (assigneeKey(candidate))}
          {@const key = assigneeKey(candidate)}
          {@const current = assignedKeys.includes(key)}
          <Command.Item value={key} onSelect={() => select(key)} data-menu-current={current ? "" : undefined}>
            <ListAvatar person={personFrom(candidate.login, undefined, candidate.avatarUrl)} size={20} />
            <span class="min-w-0 flex-1 truncate">{candidate.login}</span>
            {#if current}
              <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
            {/if}
          </Command.Item>
        {/each}
        {#if problem}
          <p class="px-2.5 py-2 text-xs text-(--solus-text-tertiary)">{problem}</p>
        {:else if visibleCandidates.length === 0}
          {#if loading || searching}
            <ContentSkeleton label="Loading people" />
          {:else}
            <p class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)">
              {query ? "No matching people" : "No people available"}
            </p>
          {/if}
        {/if}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>

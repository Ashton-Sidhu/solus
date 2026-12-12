<script module lang="ts">
  export function prCountLabel(count: number) {
    return `${count} ${count === 1 ? "session" : "sessions"} with a pull request`;
  }
</script>

<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import { ChevronDown as ChevronDownIcon } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { hoverIntent } from "../../lib/hover-intent";
  import { attentionLabel } from "../../lib/sessionUtils";
  import { prStatusBadge, REQUIRED_CHECKS_FAILING_BADGE } from "../prs/lib/pr-utils";
  import PullRequestsMenu from "./PullRequestsMenu.svelte";
  import TaskStatusGlyph from "./TaskStatusGlyph.svelte";
  import { sidebarStatusFor, type PrChip, type PrChoice } from "./lib/sidebar-rows";
  import type { SidebarSessionChild } from "../../contexts/workspace/session-sidebar.store.svelte";

  interface RowProps {
    chip: PrChip;
    choices: PrChoice[];
    onOpen: (choice: PrChoice) => void;
    onWarm?: (choice: PrChoice) => void;
    onUnlink?: (choice: PrChoice) => (() => void) | null;
    onLink?: (url: string) => Promise<void>;
    startedSessions?: SidebarSessionChild[];
    onOpenSession?: (session: SidebarSessionChild) => void;
  }
  let props: RowProps | { sessionCount: number } = $props();
  const row = $derived("chip" in props ? props : null);
  const chip = $derived(row?.chip);
  const startedSessions = $derived(row?.startedSessions ?? []);
  let menuOpen = $state(false);

  const moreCount = $derived(chip ? chip.count - 1 + startedSessions.length : 0);
  const hasMenu = $derived(moreCount > 0);

  const badge = $derived(
    chip?.state === "checksFailing"
      ? REQUIRED_CHECKS_FAILING_BADGE
      : !chip || chip.state === "approvalRequested" || chip.state === "unknown"
        ? null
        : prStatusBadge({ state: chip.state === "draft" ? "open" : chip.state, draft: chip.state === "draft" }),
  );
  const tone = $derived(
    chip?.state === "approvalRequested"
      ? "color-mix(in oklch, var(--review) 58%, var(--foreground))"
      : (badge?.tone ?? "var(--muted-foreground)"),
  );
  const StateIcon = $derived(badge?.Icon ?? GitPullRequestIcon);

  const label = $derived(!chip ? "" :
    chip.state === "approvalRequested"
      ? `Pull request #${chip.number} — your review requested`
      : chip.state === "checksFailing"
        ? `Pull request #${chip.number} — required checks failing`
        : chip.state === "unknown"
          ? `Pull request #${chip.number} — status unavailable`
          : `Pull request #${chip.number} — ${chip.state}`,
  );
  const actionLabel = $derived(
    hasMenu
      ? `${label}, and ${moreCount} more linked ${moreCount === 1 ? "item" : "items"}. Choose one.`
      : `${label}. View pull request.`,
  );

  function openChoiceExternal(choice: PrChoice, event: MouseEvent): boolean {
    const url = choice.url ?? choice.pullRequest?.url;
    if (!event.metaKey || !url) return false;

    event.preventDefault();
    void localApi.openExternal(url);
    return true;
  }
</script>

{#snippet mark(text: string)}
  <StateIcon size={12.5} class="shrink-0" aria-hidden="true" />
  <span class="tabular-nums">{text}</span>
{/snippet}

{#if "sessionCount" in props}
  {#if props.sessionCount}
    {@const countLabel = prCountLabel(props.sessionCount)}
    <span class="inline-flex shrink-0 items-center gap-[0.21875rem] text-xs text-muted-foreground" title={countLabel} role="img" aria-label={countLabel}>
      {@render mark(String(props.sessionCount))}
    </span>
  {/if}
{:else if row}
  {@const { choices, onOpen, onWarm, onUnlink, onLink, onOpenSession } = row}
  <DropdownMenu.Root bind:open={menuOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class="relative flex shrink-0 cursor-pointer items-center gap-[0.21875rem] text-xs text-(--pr-color) transition-[color,scale] duration-150 before:absolute before:-inset-x-2 before:-inset-y-1 before:content-[''] hover:text-foreground active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          style:--pr-color={tone}
          aria-label={actionLabel}
          title={actionLabel}
          {@attach !hasMenu && onWarm && choices[0] ? hoverIntent(() => onWarm(choices[0])) : undefined}
          onkeydown={(event) => {
            event.stopPropagation();
            // One pull request: Enter and Space open it, as a click does.
            if (!hasMenu && (event.key === "Enter" || event.key === " ")) return;
            if (typeof props.onkeydown === "function") props.onkeydown(event);
          }}
          onpointerdown={(event) => {
            event.stopPropagation();
            if (hasMenu && typeof props.onpointerdown === "function") props.onpointerdown(event);
          }}
          onclick={(event) => {
            event.stopPropagation();
            if (hasMenu) {
              if (typeof props.onclick === "function") props.onclick(event);
            }
            else if (choices[0] && !openChoiceExternal(choices[0], event)) onOpen(choices[0]);
          }}
          oncontextmenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            menuOpen = true;
          }}
        >
          {@render mark(`#${row.chip.number}`)}
          {#if hasMenu}
            <span class="tabular-nums text-muted-foreground">+{moreCount}</span>
            <ChevronDownIcon size={11} class="-mr-[0.14rem] shrink-0" aria-hidden="true" />
          {/if}
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      side="bottom"
      align="end"
      sideOffset={7}
      class="w-[min(20rem,calc(100vw-2rem))] min-w-0 max-h-[min(24rem,var(--bits-dropdown-menu-content-available-height))] overscroll-contain text-workspace-chrome"
    >
      <PullRequestsMenu {choices} {onOpen} {onUnlink} {onLink} />
      {#if startedSessions.length > 0}
        <DropdownMenu.Separator />
        <DropdownMenu.Label class="text-workspace-chrome">Sessions it started</DropdownMenu.Label>
        {#each startedSessions as session (session.tabId ?? session.sessionId)}
          <DropdownMenu.Item
            class="text-workspace-chrome"
            textValue={session.label}
            title={`Open ${session.label}`}
            onclick={(event) => event.stopPropagation()}
            onSelect={() => onOpenSession?.(session)}
          >
            <TaskStatusGlyph
              status={sidebarStatusFor(session.attention)}
              size={13}
              label={attentionLabel(session.attention, session.limitResetsAt)}
            />
            <span class="min-w-0 flex-1 truncate">{session.label}</span>
          </DropdownMenu.Item>
        {/each}
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}

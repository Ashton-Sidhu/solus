<script lang="ts">
  import * as Tooltip from "../ui/tooltip";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN, PAGE_SOFT_ICON_BTN } from "../../lib/page-chrome";
  import {
    ExternalLink as ArrowSquareOutIcon,
    RotateCw as ArrowClockwiseIcon,
    MessageCircleQuestion as ChatCircleQuestionIcon,
    Copy as CopyIcon,
    LoaderCircle as CircleNotchIcon,
    Ellipsis as DotsThreeIcon,
    ClipboardCheck as GuideIcon,
    Hammer as HammerIcon,
    Link as LinkIcon,
    Pen as PencilSimpleIcon,
    Undo2 as UndoIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import { tick, type Snippet } from "svelte";
  import type {
    PrLifecycleAction,
    PrStateAction,
    PullRequest,
  } from "@solus/contracts/providers";
  import type { ReviewGuideStatus } from "@solus/contracts/review";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { copyText, toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { prMenuHostActions } from "./lib/merge-readiness";

  let {
    detail,
    inHeader = false,
    number,
    actions,
    hostName,
    headRef,
    prUrl,
    onOpenPage,
    onRefresh,
    refreshing,
    onCheckout,
    checkoutBusy = false,
    onAskQuestion,
    askQuestionBusy = false,
    onFixComments,
    fixCommentsBusy = false,
    guideStatus,
    onOpenGuide,
    onGenerateGuide,
    onLifecycleAction,
    onRevert,
  }: {
    detail: PullRequest | null;
    inHeader?: boolean;
    number?: number;
    actions?: Snippet;
    hostName?: string;
    headRef?: string;
    prUrl: string | null;
    onOpenPage?: () => void;
    onRefresh: () => void;
    refreshing: boolean;
    onCheckout?: () => void;
    checkoutBusy?: boolean;
    onAskQuestion?: () => void;
    askQuestionBusy?: boolean;
    onFixComments?: () => void;
    fixCommentsBusy?: boolean;
    guideStatus?: ReviewGuideStatus;
    onOpenGuide?: () => void;
    onGenerateGuide?: () => void;
    onLifecycleAction?: (action: PrStateAction) => Promise<void>;
    onRevert?: () => Promise<void>;
  } = $props();

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let lifecycleAction = $state<PrLifecycleAction | null>(null);
  let confirmOpen = $state(false);

  const generatingGuide = $derived(
    guideStatus === "queued" || guideStatus === "generating",
  );
  const canOpenGuide = $derived(!!onOpenGuide && !!guideStatus && !generatingGuide);
  const showOutdatedGuide = $derived(
    guideStatus === "outdated" && (!!onGenerateGuide || canOpenGuide),
  );
  const openPageLabel = $derived(
    `Open on ${hostName?.includes("github") ? "GitHub" : (hostName ?? "remote")}`,
  );

  const showRevert = $derived(
    !!onRevert && !!detail && prMenuHostActions(detail, null).revert,
  );
  const allowedActions = $derived(
    new Set(detail?.viewerPermissions.actions ?? []),
  );
  const readyAction = $derived(
    !onLifecycleAction || detail?.state !== "open"
      ? null
      : detail.draft
        ? allowedActions.has("ready") ? "ready" : null
        : allowedActions.has("draft") ? "draft" : null,
  );
  const stateAction = $derived(
    !onLifecycleAction
      ? null
      : detail?.state === "open" && allowedActions.has("close")
        ? "close"
        : detail?.state === "closed" && allowedActions.has("reopen")
          ? "reopen"
          : null,
  );
  const showAgentGroup = $derived(
    !!onCheckout || !!onAskQuestion || !!onFixComments || canOpenGuide || !!onGenerateGuide,
  );
  const showHostGroup = $derived(showRevert || !!readyAction || !!stateAction);

  async function runAction(action: () => void): Promise<void> {
    open = false;
    await tick();
    action();
    requestInputFocus();
  }

  async function copy(text: string): Promise<void> {
    open = false;
    await copyText(text);
    requestInputFocus();
  }

  async function runHostAction(
    action: PrLifecycleAction,
    write: () => Promise<void>,
    failure: string,
  ) {
    if (lifecycleAction) return;
    open = false;
    lifecycleAction = action;
    try {
      await write();
    } catch (error) {
      toasts.error(failure, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      lifecycleAction = null;
      requestInputFocus();
    }
  }

  function updateLifecycle(action: PrStateAction) {
    if (!onLifecycleAction) return;
    const run = onLifecycleAction;
    void runHostAction(action, () => run(action), "Couldn't update the pull request");
  }

  function confirmRevert() {
    open = false;
    confirmOpen = true;
  }

  function runRevert() {
    if (onRevert) void runHostAction("revert", onRevert, "Couldn't open a revert pull request");
  }
</script>

{#snippet outdatedLabel()}
  <span class="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
    <span class="size-[5px] rounded-full bg-primary" aria-hidden="true"></span>
    Outdated
  </span>
{/snippet}

<div
  class={inHeader ? PAGE_PILL_GROUP : "contents"}
  role={inHeader ? "group" : undefined}
  aria-label={inHeader ? "Pull request links and more actions" : undefined}
>
  {#if number !== undefined}
    <span
      class="inline-flex h-7 shrink-0 items-center gap-1.5 px-2 text-workspace-chrome tabular-nums text-foreground"
      data-testid="pr-panel-number"
    >
      <GitPullRequestIcon class="hidden size-4 text-muted-foreground @min-[30rem]/band:block" aria-hidden="true" />
      #{number}
    </span>
  {/if}
  {#if inHeader && actions}
    {@render actions()}
  {/if}

  <Tooltip.Root disabled={open}>
    <Tooltip.Trigger onclick={() => (open = !open)}>
      {#snippet child({ props })}
        <Button
          {...props}
          bind:ref={triggerEl}
          variant="ghost"
          size={inHeader ? "icon-sm" : "icon-xs"}
          class="relative cursor-pointer {inHeader ? PAGE_PILL_ICON_BTN : PAGE_SOFT_ICON_BTN}"
          aria-label={showOutdatedGuide
            ? "More pull request actions — guide is outdated"
            : "More pull request actions"}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <DotsThreeIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
          {#if showOutdatedGuide}
            <span
              class="absolute top-[3px] right-[3px] size-[5px] rounded-full bg-primary"
              aria-hidden="true"
            ></span>
          {/if}
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content side="bottom" value={showOutdatedGuide ? "More actions · Guide is outdated" : "More actions"} />
  </Tooltip.Root>
</div>

<DropdownMenu.Root bind:open>
  <DropdownMenu.Content
    customAnchor={triggerEl}
    side="bottom"
    align="end"
    sideOffset={6}
    class="w-[min(20rem,calc(100vw-2rem))] [&_.menu-row]:text-workspace-chrome"
    onInteractOutside={(event) => {
      // The trigger is a custom anchor, so Bits UI otherwise treats its
      // pointer-down as an outside interaction and closes the menu before the
      // button's click can toggle it. Keep the current state until that click.
      if (triggerEl?.contains(event.target as Node)) event.preventDefault();
    }}
  >
    {#if headRef}
      {@const branch = headRef}
      <DropdownMenu.Item onSelect={() => void copy(branch)}>
        <CopyIcon size={14} />
        <span class="whitespace-nowrap">Copy branch name</span>
      </DropdownMenu.Item>
    {/if}
    {#if prUrl}
      {@const url = prUrl}
      <DropdownMenu.Item onSelect={() => void copy(url)}>
        <LinkIcon size={14} />
        Copy link
      </DropdownMenu.Item>
    {/if}
    {#if onOpenPage}
      {@const openPage = onOpenPage}
      <DropdownMenu.Item onSelect={() => void runAction(openPage)}>
        <ArrowSquareOutIcon size={14} />
        {openPageLabel}
      </DropdownMenu.Item>
    {/if}
    <DropdownMenu.Item
      disabled={refreshing}
      onSelect={() => void runAction(onRefresh)}
    >
      <ArrowClockwiseIcon
        size={14}
        class={refreshing ? "animate-spin [animation-duration:0.9s] motion-reduce:animate-none" : ""}
      />
      {refreshing ? "Refreshing…" : "Refresh pull request"}
    </DropdownMenu.Item>

    {#if showAgentGroup}
      <DropdownMenu.Separator />
    {/if}
    {#if onCheckout}
      {@const checkout = onCheckout}
      <DropdownMenu.Item disabled={checkoutBusy} onSelect={() => void runAction(checkout)}>
        {#if checkoutBusy}
          <CircleNotchIcon size={14} class="animate-spin [animation-duration:0.9s] motion-reduce:animate-none" />
        {:else}
          <GitPullRequestIcon size={14} />
        {/if}
        {checkoutBusy ? "Preparing checkout…" : "Check out"}
      </DropdownMenu.Item>
    {/if}
    {#if onAskQuestion}
      {@const ask = onAskQuestion}
      <DropdownMenu.Item
        disabled={askQuestionBusy}
        class="h-auto min-h-11 items-start gap-2.5 py-2"
        onSelect={() => void runAction(ask)}
      >
        <ChatCircleQuestionIcon size={14} class="mt-0.5 shrink-0" />
        <span class="flex min-w-0 flex-1 flex-col gap-px">
          <span>{askQuestionBusy ? "Preparing…" : "Ask a question"}</span>
          <span class="text-xs leading-[1.35] text-muted-foreground">
            Opens a PR-aware session with an editable question.
          </span>
        </span>
      </DropdownMenu.Item>
    {/if}
    {#if onFixComments}
      {@const fix = onFixComments}
      <DropdownMenu.Item
        disabled={fixCommentsBusy}
        onSelect={() => void runAction(fix)}
      >
        <HammerIcon size={14} />
        {fixCommentsBusy ? "Preparing…" : "Draft fixes for comments"}
      </DropdownMenu.Item>
    {/if}
    {#if canOpenGuide && onOpenGuide}
      {@const openGuide = onOpenGuide}
      <DropdownMenu.Item onSelect={() => void runAction(openGuide)}>
        <GuideIcon size={14} />
        Open review guide
        {#if showOutdatedGuide && !onGenerateGuide}
          {@render outdatedLabel()}
        {/if}
      </DropdownMenu.Item>
    {/if}
    {#if onGenerateGuide}
      {@const generate = onGenerateGuide}
      <DropdownMenu.Item
        disabled={generatingGuide}
        onSelect={() => void runAction(generate)}
      >
        <GuideIcon size={14} />
        {generatingGuide
          ? "Generating review guide…"
          : guideStatus === "failed"
            ? "Retry review guide"
            : guideStatus
              ? "Regenerate review guide"
              : "Generate review guide"}
        {#if showOutdatedGuide}
          {@render outdatedLabel()}
        {/if}
      </DropdownMenu.Item>
    {/if}

    {#if showHostGroup}
      <DropdownMenu.Separator />
    {/if}
    {#if showRevert}
      <DropdownMenu.Item
        disabled={!!lifecycleAction}
        onSelect={confirmRevert}
      >
        <UndoIcon size={14} />
        Revert changes
      </DropdownMenu.Item>
    {/if}
    {#if readyAction === "ready"}
      <DropdownMenu.Item
        disabled={!!lifecycleAction}
        onSelect={() => updateLifecycle("ready")}
      >
        <GitPullRequestIcon size={14} />
        Mark ready for review
      </DropdownMenu.Item>
    {:else if readyAction === "draft"}
      <DropdownMenu.Item
        disabled={!!lifecycleAction}
        onSelect={() => updateLifecycle("draft")}
      >
        <PencilSimpleIcon size={14} />
        Convert to draft
      </DropdownMenu.Item>
    {/if}
    {#if stateAction === "close"}
      <DropdownMenu.Item
        disabled={!!lifecycleAction}
        onSelect={() => updateLifecycle("close")}
      >
        <GitPullRequestIcon size={14} />
        Close pull request
      </DropdownMenu.Item>
    {:else if stateAction === "reopen"}
      <DropdownMenu.Item
        disabled={!!lifecycleAction}
        onSelect={() => updateLifecycle("reopen")}
      >
        <GitPullRequestIcon size={14} />
        Reopen pull request
      </DropdownMenu.Item>
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>

<ActionConfirm
  bind:open={confirmOpen}
  title="Revert these changes?"
  description="This opens a new pull request that reverses the changes merged by #{detail?.number ?? ''}."
  confirmLabel="Create revert PR"
  onConfirm={runRevert}
/>

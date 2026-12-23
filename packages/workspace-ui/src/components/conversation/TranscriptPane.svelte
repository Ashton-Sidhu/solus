<script lang="ts">
  import { chatPreferences } from "../../lib/chat-preferences.svelte";
  import { untrack, type Snippet } from "svelte";
  import { getClientShellContext } from "../../contexts";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { getOuterScrollbarContext } from "../layout/lib/outer-scrollbar.context";
  import { FindBar } from "../ui/find-bar";
  import ConversationLoading from "./ConversationLoading.svelte";
  import ConversationMinimap from "./ConversationMinimap.svelte";
  import EarlierTurns from "./EarlierTurns.svelte";
  import VirtualTranscript from "./VirtualTranscript.svelte";
  import { conversationFindTopInset } from "./lib/find";
  import { createNavItemBuilder } from "./lib/minimap";
  import type { TranscriptView } from "./lib/transcript-view.svelte";
  import type { Turn } from "./lib/turns";
  import type { UserBurst } from "./lib/user-burst";

  interface Props {
    view: TranscriptView;
    transcriptId: string;
    conversationTabId?: string;
    findLabel: string;
    hasFocus: boolean;
    takesFocus?: boolean;
    isHidden?: boolean;
    topInset?: number;
    bottomInset: string;
    reservedTurn?: { key: string; minHeight: string };
    header?: Snippet;
    children: Snippet<[Turn, number, UserBurst]>;
    footer?: Snippet;
    overlay?: Snippet;
  }
  let {
    view, transcriptId, conversationTabId, findLabel, hasFocus, takesFocus = false, isHidden = view.isSettling,
    topInset = 0, bottomInset, reservedTurn, header, children, footer, overlay,
  }: Props = $props();

  function selectInlineCode(event: MouseEvent) {
    if (!chatPreferences.selectCode.enabled || event.defaultPrevented || event.button !== 0) return;
    const code = event.target instanceof Element ? event.target.closest("code") : null;
    if (!code || !code.closest(".prose") || code.closest("pre, a, button, .not-prose, [contenteditable=true]")) return;
    code.ownerDocument.getSelection()?.selectAllChildren(code);
  }

  const shell = getClientShellContext();
  const outerScrollbar = getOuterScrollbarContext();
  const { arrival, find, older, options, size } = untrack(() => view);
  const { virtualizer } = options.viewState;

  $effect(() => {
    const element = view.scroll;
    if (!outerScrollbar || !element || !options.isVisible()) return;
    return untrack(() => outerScrollbar.register(element));
  });

  const buildNavItems = createNavItemBuilder();
  const navItems = $derived(shell.hasProjectPanel ? buildNavItems(options.messages()) : []);

  useKeybinding("conversation.find", () => view.openFind(), { enabled: () => hasFocus });
  useKeybinding("conversation.close-find", () => view.closeFind(), { enabled: () => find.isOpen && hasFocus });
  useKeybinding("conversation.scroll-top", () => view.scrollToTop(), { enabled: () => hasFocus });
  useKeybinding("conversation.scroll-bottom", () => void view.jumpToEnd(), { enabled: () => hasFocus });
</script>

<div class="cv-root relative min-h-0 flex-1">
  {#if isHidden}
    <div class="pointer-events-none absolute inset-0">
      <ConversationLoading />
    </div>
  {/if}
  {#if find.isOpen}
    <div class="absolute right-3 z-20" style:top="{conversationFindTopInset(topInset > 0)}px">
      <FindBar
        bind:this={view.findBar}
        query={find.query}
        current={options.isVisible() ? find.position : 0}
        total={options.isVisible() ? find.total : 0}
        onQueryChange={(value) => view.setFindQuery(value)}
        onNext={() => view.navigateFind(1)}
        onPrev={() => view.navigateFind(-1)}
        onClose={() => view.closeFind()}
        placeholder={findLabel}
        ariaLabel={findLabel}
        debounceMs={120}
      />
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={view.scroll}
    data-slot="transcript"
    data-conversation-tab-id={conversationTabId}
    tabindex={takesFocus ? -1 : undefined}
    class:outer-scroll-source={!!outerScrollbar}
    class="conversation-selectable h-full overflow-y-auto overflow-x-hidden px-4 pt-1 outline-none"
    style="overscroll-behavior-y:contain;overflow-anchor:none"
    style:padding-bottom={bottomInset}
    ondblclick={selectInlineCode}
    onscroll={() => view.scrolled()}
  >
    {#if shell.hasProjectPanel}
      <ConversationMinimap
        items={navItems}
        paneWidth={size.width}
        viewport={size.height}
        geometryRevision={virtualizer.revision}
        topForMessage={(id) => view.topOfMessage(id)}
        scrollEl={view.scroll}
        isActive={options.isVisible()}
        {topInset}
        prepareNavigate={(id, offset, cancelled) => view.revealMessage(id, offset, cancelled)}
      />
    {/if}

    <div
      bind:this={view.column}
      class={[
        "w-full",
        (options.hasOlder() || older.fillsFromEnd) && "flex min-h-full flex-col *:shrink-0 [&>.cv-list]:grow [&>.cv-list]:content-end",
        options.isWaitingForHistory() || (isHidden && older.loading) ? "opacity-0" : "motion-safe:transition-opacity motion-safe:duration-100 motion-safe:ease-out",
        older.fillsFromEnd && "motion-safe:[&>.cv-list>.virtual-turn]:transition-opacity motion-safe:[&>.cv-list>.virtual-turn]:duration-100",
        older.fillsFromEnd && older.loading && !isHidden && !arrival.isAwayFromEnd && "motion-safe:starting:[&>.cv-list>.virtual-turn]:opacity-0",
      ]}
      class:invisible={isHidden}
      inert={isHidden}
      style="max-width:var(--solus-reading-max);margin-inline:auto;--transcript-gutter:{size.gutter}px;--wide-render-room:{size.wideRoom}px"
      style:padding-top={topInset ? `${topInset}px` : undefined}
    >
      {#if options.hasOlder() || older.error}
        <EarlierTurns loading={older.loading} error={older.error} onLoad={() => void older.load(true)} />
      {/if}
      {@render header?.()}
      <VirtualTranscript
        tabId={transcriptId}
        turns={view.turns}
        {virtualizer}
        {reservedTurn}
        scrollElement={view.scroll}
        paintReady={!view.isSettling}
        endFollow={() => view.follower}
        active={options.isVisible()}
        bind:element={view.rows}
        {children}
      />
      {@render footer?.()}
    </div>
  </div>

  {@render overlay?.()}
</div>

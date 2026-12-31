<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade } from "svelte/transition";
  import {
    Maximize as ArrowsOutIcon,
    Minimize as ArrowsInIcon,
    FoldHorizontal as NarrowIcon,
    UnfoldHorizontal as WidenIcon,
  } from "@lucide/svelte";
  import { getSettingsContext } from "../../contexts/app/settings.context.svelte";
  import { getSurfaceContext, hasSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { runtime } from "../../contexts/app/runtime.svelte";
  import { FOCUS_INPUT_EVENT, requestInputFocus } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { UNMEASURED_REPLY_HEIGHT } from "@solus/contracts/session-history";
  import { APP_DATA_CHANGED_MESSAGE, answerAppCall, appCallMessageSchema, appResultMessage, type AppFrameDesktop } from "@solus/client-core/app-calls";
  import { browserAppClient } from "./lib/app-client";
  import { buildSandboxThemeCss, wrapSandboxSrcdoc } from "../../lib/artifactSandbox";
  import {
    artifactHeightMessageSchema,
    expandScale,
    lastReportedHeights,
    rememberReportedHeight,
    holdFrameHeight,
    renderKeyOf,
    storedHeightAt,
    type StoredFrameSizes,
  } from "./lib/artifact-view";
  import { getHtmlBlockOrigin } from "../conversation/lib/html-block-origin";
  import { getArtifactGroupActions } from "../conversation/lib/artifact-revisions-context";
  import { getTranscriptDisclosure } from "../conversation/lib/transcript-disclosure.svelte";
  import { portal } from "../portal";
  import { scrollContainerOf } from "../../lib/scroll-container";
  import { isMac } from "../../lib/keybindings/match";
  import { getKeybindingsContext } from "../../lib/keybindings/dispatcher.svelte";
  import { withRenderSelection } from "../conversation/lib/citation-selection";
  import { getRenderCiteTab, openRenderSelectionMenu } from "./lib/render-citation";
  import {
    artifactKeyMessageSchema,
    artifactLinkMessageSchema,
    artifactSelectionMenuMessageSchema,
    framePointInWindow,
    openRenderLink,
    renderCiteChords,
    renderShortcutChords,
    isRenderShortcut,
  } from "./lib/render-input";

  interface Props {
    html?: string;
    loadHtml?: () => Promise<void>;
    heightKey?: string;
    children?: Snippet;
    actions?: Snippet;
    header?: Snippet<[pill: Snippet<[Snippet]>, controls: Snippet<[Snippet]>]>;
    loading?: Snippet;
    fillAvailable?: boolean;
    expandable?: boolean;
    lazy?: boolean;
    reloadKey?: number;
    onExpandOnTouch?: () => void;
    isDark?: boolean;
    tooltips?: boolean;
    isolated?: boolean;
    app?: { network: readonly string[]; call(name: string, argumentsJson: string): Promise<string>; desktop?: AppFrameDesktop };
    openAt?: { route: string } | null;
    dataVersion?: number;
    storedSizes?: StoredFrameSizes;
  }

  let {
    html,
    loadHtml,
    heightKey,
    children,
    actions,
    header,
    loading,
    fillAvailable = false,
    expandable = true,
    lazy = true,
    reloadKey = 0,
    isDark,
    tooltips = true,
    onExpandOnTouch,
    isolated = false,
    app,
    openAt = null,
    dataVersion = 0,
    storedSizes,
  }: Props = $props();
  const ownerWindow = getOwnerWindow();

  const isApp = $derived(app !== undefined && !isolated);
  const appNetwork = $derived(isApp ? (app?.network ?? []) : null);
  const appDesktop = $derived(isApp ? app?.desktop : undefined);

  const settings = untrack(() => isDark) === undefined ? getSettingsContext() : null;
  const dark = $derived(isDark ?? settings!.isDark);

  const srcdoc = $derived(html === undefined ? null : wrapSandboxSrcdoc(html, untrack(() => dark), isolated, appNetwork ? { network: appNetwork, desktop: appDesktop !== undefined } : undefined));

  let frameResult = $state<{ srcdoc: string; reloadKey: number } | null>(null);
  const frameSettled = $derived(frameResult !== null && frameResult.srcdoc === srcdoc && frameResult.reloadKey === reloadKey);
  let revealing = $state(false);
  let iframeEl = $state<HTMLIFrameElement | null>(null);
  const workspace = hasSurfaceContext() ? getSurfaceContext().workspace : null;
  const shortcutChords = $derived(settings ? renderShortcutChords(settings.keybindings, isMac) : []);
  const citeTab = getRenderCiteTab();
  const keybindings = citeTab ? getKeybindingsContext() : null;
  const citeTabId = $derived(isApp ? null : citeTab?.() ?? null);
  const citeChords = $derived(citeTabId && settings ? renderCiteChords(settings.keybindings, isMac) : []);
  function syncShortcuts() {
    iframeEl?.contentWindow?.postMessage({
      type: "solus-artifact-shortcuts",
      chords: [...citeChords, ...shortcutChords],
      hasSelectionMenu: citeTabId !== null,
    }, "*");
  }
  $effect(syncShortcuts);
  function syncTheme() {
    iframeEl?.contentWindow?.postMessage({
      type: "solus-artifact-theme",
      css: buildSandboxThemeCss(dark),
    }, "*");
  }

  $effect(() => {
    void dark;
    let cancelled = false;
    void tick().then(() => { if (!cancelled) syncTheme(); });
    return () => { cancelled = true; };
  });

  let frameEl = $state<HTMLDivElement | null>(null);
  const origin = getHtmlBlockOrigin();
  const rememberedHeights = untrack(() => {
    const key = heightKey ?? html;
    return key === undefined ? undefined : lastReportedHeights(key);
  });
  let contentHeight = $state(origin ? UNMEASURED_REPLY_HEIGHT : 120);
  let hasHeight = $state(false);
  let frameWidth = $state(0);
  const storedHeight = $derived(hasHeight ? undefined : (
    storedHeightAt(storedSizes?.heights, frameWidth) ?? storedHeightAt(rememberedHeights, frameWidth)
      ?? storedSizes?.heights[0]?.[1] ?? rememberedHeights?.[0]?.[1]
  ));
  const frameHeight = $derived(storedHeight ?? contentHeight);
  $effect(() => {
    if (!hasHeight && storedHeight === undefined && !isApp && (html !== undefined || loadHtml) && frameEl) return holdFrameHeight(frameEl);
  });
  let expanded = $state(false);

  const groupActions = getArtifactGroupActions();
  const actionTarget = $derived(!expanded ? groupActions?.() : undefined);
  const disclosures = getTranscriptDisclosure();
  const widthKey = $derived(heightKey ?? html);
  const wideChoice = $derived(
    origin && widthKey !== undefined && !isApp && !fillAvailable ? disclosures.forKey(`wide:${renderKeyOf(widthKey)}`) : null,
  );
  const sideRoom = $derived(wideChoice ? (origin?.().sideRoom ?? 0) : 0);
  const isWide = $derived(sideRoom > 0 && !!wideChoice?.isWide && !expanded);

  function toggleWide() {
    if (wideChoice) wideChoice.isWide = !wideChoice.isWide;
    requestInputFocus();
  }

  let isNearViewport = $state(untrack(() => !lazy));
  let nativeWidth = $state(0);
  let avail = $state({ w: 0, h: 0 });

  $effect(() => {
    if (isNearViewport && loadHtml) void untrack(loadHtml);
  });

  $effect(() => {
    if (isNearViewport) return;
    const element = frameEl;
    if (!element) return;
    if (!("IntersectionObserver" in window)) {
      isNearViewport = true;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          isNearViewport = true;
          observer.disconnect();
        }
      },
      { root: element.closest("[data-conversation-tab-id]") ?? scrollContainerOf(element), rootMargin: "1000px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });

  $effect(() => {
    function onMessage(e: MessageEvent) {
      if (!iframeEl || e.source !== iframeEl.contentWindow) return;
      if (isApp) return;
      const parsed = artifactHeightMessageSchema.safeParse(e.data);
      if (!parsed.success || parsed.data.h <= 0) return;
      const height = Math.max(40, Math.ceil(parsed.data.h));
      if (hasHeight && origin && !expanded && height !== contentHeight && ownerWindow.document.activeElement === iframeEl) {
        origin().onFocusedFrameResized();
      }
      contentHeight = height;
      hasHeight = true;
      const key = heightKey ?? html;
      if (!expanded && !isWide && frameWidth > 0) {
        if (key !== undefined) rememberReportedHeight(key, frameWidth, contentHeight);
        storedSizes?.report?.(frameWidth, contentHeight);
      }
    }
    ownerWindow.addEventListener("message", onMessage);
    return () => ownerWindow.removeEventListener("message", onMessage);
  });

  $effect(() => {
    const calls = isApp ? app : undefined;
    if (!calls) return;
    const callHost = (name: string, argumentsJson: string) => calls.call(name, argumentsJson);
    const client = calls.desktop ? { ...browserAppClient, desktop: calls.desktop.call } : browserAppClient;
    function onCall(e: MessageEvent) {
      const frame = iframeEl;
      if (!frame || e.source !== frame.contentWindow) return;
      const message = appCallMessageSchema.safeParse(e.data);
      if (!message.success) return;
      const answer = answerAppCall(callHost, message.data.name, message.data.args, client);
      void appResultMessage(message.data.id, answer).then((result) => frame.contentWindow?.postMessage(result, "*"));
    }
    ownerWindow.addEventListener("message", onCall);
    return () => ownerWindow.removeEventListener("message", onCall);
  });

  $effect(() => appDesktop?.subscribe(({ event, detail }) => {
    iframeEl?.contentWindow?.postMessage({ type: "solus-app-event", event, detail }, "*");
  }));

  $effect(() => {
    if (openAt && frameSettled && isApp) iframeEl?.contentWindow?.postMessage({ type: "solus-app-event", event: "open-route", detail: openAt }, "*");
  });

  let postedDataVersion = untrack(() => dataVersion);
  $effect(() => {
    if (dataVersion === postedDataVersion) return;
    postedDataVersion = dataVersion;
    if (isApp) iframeEl?.contentWindow?.postMessage(APP_DATA_CHANGED_MESSAGE, "*");
  });

  $effect(() => {
    function onInput(e: MessageEvent) {
      const frame = iframeEl;
      if (!frame || e.source !== frame.contentWindow) return;
      if (ownerWindow.document.activeElement !== frame || ownerWindow.navigator.userActivation?.isActive === false) return;
      const link = isolated ? null : artifactLinkMessageSchema.safeParse(e.data);
      if (link?.success) return openRenderLink(link.data.url, workspace);
      const menu = citeTabId ? artifactSelectionMenuMessageSchema.safeParse(e.data) : null;
      if (citeTabId && menu?.success) {
        return openRenderSelectionMenu(ownerWindow, { tabId: citeTabId, text: menu.data.text, ...framePointInWindow(frame, menu.data) });
      }
      const key = artifactKeyMessageSchema.safeParse(e.data);
      if (!key.success) return;
      const text = key.data.selection;
      if (citeTabId && text && isRenderShortcut(citeChords, key.data)) {
        return withRenderSelection({ tabId: citeTabId, text }, () => keybindings?.runAction("conversation.cite"));
      }
      if (!isRenderShortcut(shortcutChords, key.data)) return;
      const { code, key: keyName, metaKey, ctrlKey, altKey, shiftKey, repeat } = key.data;
      frame.dispatchEvent(new KeyboardEvent("keydown", {
        code, key: keyName, metaKey, ctrlKey, altKey, shiftKey, repeat, bubbles: true, cancelable: true,
      }));
    }
    ownerWindow.addEventListener("message", onInput);
    return () => ownerWindow.removeEventListener("message", onInput);
  });

  const handsOffOnTouch = $derived(!!onExpandOnTouch && runtime.isTouchDevice);

  function toggleExpand() {
    if (handsOffOnTouch) {
      onExpandOnTouch?.();
      return;
    }
    if (expanded) {
      expanded = false;
      requestInputFocus();
    } else {
      nativeWidth = iframeEl?.offsetWidth ?? 0;
      expanded = true;
    }
  }

  $effect(() => {
    if (handsOffOnTouch) expanded = false;
  });

  $effect(() => {
    if (!expanded || !frameEl) return;
    const update = () => {
      if (frameEl) avail = { w: frameEl.clientWidth, h: frameEl.clientHeight };
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(frameEl);
    return () => ro.disconnect();
  });

  const scale = $derived(
    expanded ? expandScale(nativeWidth, frameHeight, avail) : 1,
  );

  $effect(() => {
    if (!expanded) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        expanded = false;
        requestInputFocus();
      }
    }
    function onFocusRequest(e: Event) {
      if (e instanceof CustomEvent && e.detail?.tabId) expanded = false;
    }
    ownerWindow.addEventListener("keydown", onKey);
    window.addEventListener(FOCUS_INPUT_EVENT, onFocusRequest);
    return () => {
      ownerWindow.removeEventListener("keydown", onKey);
      window.removeEventListener(FOCUS_INPUT_EVENT, onFocusRequest);
    };
  });

  const colorScheme = $derived(dark ? "dark" : "light");
  const frameSize = $derived(
    isApp ? "" : expanded ? `width:${nativeWidth}px;height:${frameHeight}px;transform:scale(${scale})` : `height:${frameHeight}px`,
  );
</script>

{#snippet frameActions()}
  {@render actions?.()}
  {#if sideRoom > 0 && !expanded}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button
            {...tooltipProps}
            type="button"
            class="artifact-action"
            data-testid="artifact-widen"
            aria-label={isWide ? "Fit to column" : "Widen"}
            aria-pressed={isWide}
            onclick={toggleWide}
          >
            {#if isWide}
              <NarrowIcon size={14} />
            {:else}
              <WidenIcon size={14} />
            {/if}
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={isWide ? "Fit to column" : "Widen"} />
    </TooltipUI.Root>
  {/if}
  {#if expandable}
    {#snippet expandButton(extra: import("svelte/elements").HTMLButtonAttributes)}
      <button
        {...extra}
        class="artifact-action"
        data-testid="artifact-expand"
        title={tooltips ? undefined : expanded ? "Collapse · Esc" : "Expand"}
        onclick={toggleExpand}
        aria-label={expanded ? "Collapse artifact" : "Expand artifact"}
      >
        {#if expanded}
          <ArrowsInIcon size={14} weight="bold" />
        {:else}
          <ArrowsOutIcon size={14} weight="bold" />
        {/if}
      </button>
    {/snippet}
    {#if tooltips}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            {@render expandButton(tooltipProps)}
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={expanded ? "Collapse · Esc" : "Expand"} />
      </TooltipUI.Root>
    {:else}
      {@render expandButton({})}
    {/if}
  {/if}
{/snippet}

{#snippet pill(content: Snippet)}
  <div class="artifact-actions is-inline">{@render content()}</div>
{/snippet}

{#snippet controls(lead: Snippet)}
  <div class="artifact-actions is-inline">
    {@render lead()}
    {@render frameActions()}
  </div>
{/snippet}

{#if header}
  {@render header(pill, controls)}
{/if}

{#if expanded}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="artifact-backdrop modal-backdrop"
    onclick={() => {
      expanded = false;
      requestInputFocus();
    }}
  ></div>
{/if}

<div
  class="artifact-frame"
  class:expanded
  class:is-app={isApp}
  class:fill-available={fillAvailable}
  class:is-wide={isWide}
  style:width={isWide ? `calc(100% + ${2 * sideRoom}px)` : undefined}
  style:margin-inline={isWide ? `-${sideRoom}px` : undefined}
  data-testid="artifact-view"
  bind:this={frameEl}
  bind:clientWidth={frameWidth}
>
  {#if children}
    {@render children()}
  {:else if html !== undefined && isNearViewport && srcdoc !== null}
    {#key reloadKey}
      <iframe
        bind:this={iframeEl}
        title="Rendered artifact"
        class="artifact-iframe"
        class:is-pending={!frameSettled}
        class:is-revealing={revealing && frameSettled}
        class:animates-height={!isApp && (origin ? !!loading || (hasHeight && frameSettled && !revealing) : frameSettled)}
        class:is-app={isApp}
        class:fill-available={fillAvailable}
        data-testid="artifact-iframe"
        sandbox={isolated ? "allow-scripts" : isApp ? "allow-scripts allow-forms allow-modals allow-downloads" : "allow-scripts allow-popups allow-forms allow-modals allow-downloads"}
        allow={appDesktop ? "clipboard-write; microphone *; camera *; display-capture *" : "clipboard-write"}
        style="color-scheme:{colorScheme};{frameSize}"
        onload={() => {
          frameResult = { srcdoc: srcdoc ?? "", reloadKey };
          revealing = !isApp && !loading;
          syncTheme();
          syncShortcuts();
        }}
        onanimationend={() => (revealing = false)}
        {srcdoc}
      ></iframe>
    {/key}
    {#if !frameSettled && !loading}
      <div class="absolute inset-0" role="status" aria-busy="true" aria-label="Loading artifact"></div>
    {/if}
  {:else}
    <div class="artifact-placeholder" style={isApp ? undefined : `height:${frameHeight}px`}></div>
  {/if}
  {#if loading && !children && !frameSettled}
    <div
      class="absolute inset-0 overflow-hidden bg-(--solus-container-bg)"
      out:fade={{ duration: prefersReducedMotion.current ? 0 : 220 }}
    >
      {@render loading()}
    </div>
  {/if}

  {#if (!header || expanded) && (children || frameSettled) && (actions || expandable || sideRoom > 0)}
    {#if actionTarget}
      <div use:portal={actionTarget} class="artifact-actions is-inline is-grouped">
        {@render frameActions()}
      </div>
    {:else}
      <div class="artifact-actions">
        {@render frameActions()}
      </div>
    {/if}
  {/if}
</div>

<style>
  .artifact-frame {
    position: relative;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    border: 0;
    background: transparent;
  }

  .artifact-frame.is-wide {
    max-width: none;
  }

  .artifact-frame.fill-available {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 100%;
  }

  .artifact-frame.is-app {
    height: min(34rem, 80svh);
  }

  .artifact-frame.is-app.fill-available {
    height: auto;
    min-height: 0;
  }

  .artifact-frame.is-app.expanded {
    height: auto;
  }

  .artifact-iframe.is-app {
    height: 100%;
    transition: opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .artifact-iframe.is-app.fill-available {
    flex: 1 1 0;
    min-height: 0;
  }

  .artifact-frame.expanded {
    position: fixed;
    inset: 2.5rem;
    z-index: 60;
    display: flex;
    align-items: safe center;
    justify-content: safe center;
    overflow: auto;
    background: var(--solus-container-bg);
    border: 0.0625rem solid var(--solus-tool-border);
    border-radius: 1rem;
    box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.45);
  }

  :global(.cv-list > *:has(.artifact-frame.expanded)),
  :global(.tab-slot:has(.artifact-frame.expanded)) {
    content-visibility: visible;
    contain-intrinsic-size: auto;
  }

  .artifact-backdrop {
    position: fixed;
    inset: 0;
    z-index: 59;
  }

  .artifact-iframe {
    display: block;
    width: 100%;
    width: round(down, 100%, 1px);
    border: 0;
    background: transparent;
    transform-origin: center center;
  }

  .artifact-iframe.is-pending {
    opacity: 0;
    visibility: hidden;
    transition: none;
  }

  @keyframes artifact-reveal {
    from { opacity: 0; }
  }

  .artifact-iframe.is-revealing {
    animation: artifact-reveal 280ms cubic-bezier(0.33, 0, 0.2, 1);
  }

  .artifact-iframe.animates-height {
    transition: height 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .artifact-iframe.fill-available {
    flex-grow: 1;
    min-height: 100%;
  }

  .artifact-frame.expanded .artifact-iframe {
    transition: none;
  }

  .artifact-frame.expanded .artifact-iframe.is-app {
    width: 100%;
    height: 100%;
  }

  @media (prefers-reduced-motion: reduce) {
    .artifact-iframe.is-revealing {
      animation-duration: 0s;
    }
    .artifact-iframe.is-app,
    .artifact-iframe.animates-height {
      transition: none;
    }
  }

  .artifact-placeholder {
    display: block;
    width: 100%;
  }

  @media (max-width: 40rem) {
    .artifact-frame.expanded {
      border-radius: min(2vw, 0.75rem);
      inset:
        max(0.5rem, env(safe-area-inset-top, 0))
        max(0.5rem, env(safe-area-inset-right, 0))
        max(0.5rem, env(safe-area-inset-bottom, 0))
        max(0.5rem, env(safe-area-inset-left, 0));
    }
  }

  .artifact-actions {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    display: inline-flex;
    gap: 0.125rem;
    padding: 0.125rem;
    border-radius: 0.5rem;
    border: 0.0625rem solid
      color-mix(in srgb, var(--solus-tool-border) 40%, transparent);
    background: color-mix(in srgb, var(--solus-container-bg) 80%, transparent);
    backdrop-filter: blur(0.375rem);
    -webkit-backdrop-filter: blur(0.375rem);
    opacity: 0;
    transform: translateY(-0.1875rem) scale(0.96);
    transition:
      opacity 0.16s ease,
      transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .artifact-actions.is-inline {
    position: static;
    flex-shrink: 0;
    align-items: center;
    opacity: 1;
    transform: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .artifact-actions:not(:has(> *)) {
    display: none;
  }

  .artifact-actions.is-grouped {
    padding: 0;
    border: 0;
    background: transparent;
  }

  .artifact-actions :global(.artifact-action) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 0.375rem;
    border: 0;
    background: transparent;
    color: var(--muted-foreground);
    cursor: pointer;
    text-decoration: none;
    transition:
      background 0.16s ease,
      color 0.16s ease,
      transform 0.12s ease;
  }

  .artifact-actions :global(.artifact-action.is-labelled) {
    width: auto;
    gap: 0.3125rem;
    padding-inline: 0.5rem;
    font-size: var(--text-xs);
    font-weight: 500;
  }

  .artifact-frame:hover .artifact-actions,
  .artifact-frame:focus-within .artifact-actions,
  .artifact-frame.expanded .artifact-actions {
    opacity: 1;
    transform: translateY(0) scale(1);
  }

  @media (hover: none), (pointer: coarse) {
    .artifact-actions {
      opacity: 1;
      transform: none;
    }

    .artifact-actions :global(.artifact-action) {
      width: 2.5rem;
      height: 2.5rem;
    }

    .artifact-actions :global(.artifact-action.is-labelled) {
      width: auto;
    }
  }

  .artifact-actions :global(.artifact-action:hover:not(:disabled)) {
    background: var(--solus-surface-hover);
    color: var(--solus-accent);
  }

  .artifact-actions :global(.artifact-action:disabled) {
    cursor: default;
    opacity: 0.45;
  }

  .artifact-actions :global(.artifact-action.is-copied) {
    background: color-mix(
      in srgb,
      var(--solus-accent-soft) 70%,
      var(--solus-container-bg)
    );
    color: var(--solus-accent);
  }

  .artifact-actions :global(.artifact-action:active) {
    transform: scale(0.96);
  }

  .artifact-actions :global(.artifact-action:focus-visible) {
    outline: 0.125rem solid var(--solus-accent);
    outline-offset: -0.125rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .artifact-actions,
    .artifact-actions :global(.artifact-action) {
      transition:
        opacity 0.16s ease,
        background 0.16s ease,
        color 0.16s ease,
        border-color 0.16s ease;
      transform: none;
    }
    .artifact-frame:hover .artifact-actions,
    .artifact-frame:focus-within .artifact-actions,
    .artifact-frame.expanded .artifact-actions,
    .artifact-actions :global(.artifact-action:active) {
      transform: none;
    }
  }
</style>

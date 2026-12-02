<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import {
    Maximize as ArrowsOutIcon,
    Minimize as ArrowsInIcon,
    FoldHorizontal as NarrowIcon,
    UnfoldHorizontal as WidenIcon,
  } from "@lucide/svelte";
  import { getSettingsContext } from "../../contexts/app/settings.context.svelte";
  import { getSurfaceContext, hasSurfaceContext } from "../../contexts/app/surface-context.svelte";
  import { runtime } from "../../contexts/app/runtime.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { APP_DATA_CHANGED_MESSAGE, answerAppCall, appCallMessageSchema, appResultMessage, type AppFrameDesktop } from "@solus/client-core/app-calls";
  import { browserAppClient } from "./lib/app-client";
  import { buildSandboxThemeCss, wrapSandboxSrcdoc } from "../../lib/artifactSandbox";
  import {
    artifactHeightMessageSchema,
    expandScale,
    lastReportedHeight,
    rememberReportedHeight,
    holdFrameHeight,
    renderKeyOf,
    storedHeightAt,
    type StoredFrameSizes,
  } from "./lib/artifact-view";
  import { getHtmlBlockOrigin } from "../conversation/lib/html-block-origin";
  import { getTranscriptDisclosure } from "../conversation/lib/transcript-disclosure.svelte";
  import { scrollContainerOf } from "../../lib/scroll-container";
  import { isMac } from "../../lib/keybindings/match";
  import {
    artifactKeyMessageSchema,
    artifactLinkMessageSchema,
    openRenderLink,
    renderShortcutChords,
    isRenderShortcut,
  } from "./lib/render-input";

  /**
   * The one place agent HTML runs: a sandboxed iframe carrying a
   * mirror of the live Solus theme, growing to the height its content reports,
   * and expanding to a fullscreen overlay without ever being re-created.
   *
   * Every render surface in Solus goes through this component — the artifact
   * card, an HTML block in a reply, a document or plan embed, an `.html` file
   * preview. Image artifacts are the one render that is not HTML; they reuse
   * the frame's chrome through `children` rather than growing a second one.
   */
  interface Props {
    /** The markup to run. Undefined renders nothing — the caller owns its own
     *  loading state, which must not sit inside an expandable frame. */
    html?: string;
    /** The text the frame's last height is remembered under. Defaults to
     *  `html`. A caller that rewrites its markup before the frame runs it
     *  passes the original, so it can reserve that height while it waits. */
    heightKey?: string;
    /** Rendered in place of the iframe. The image artifact's one use. */
    children?: Snippet;
    /** Extra buttons for the hover action cluster, before Expand. */
    actions?: Snippet;
    /** A header row above the frame, such as the artifact rail. It gets
     *  `pill(content)`, which draws content in a pill of the frame's style,
     *  and `controls(lead)`, the frame's own pill: `lead`, then the actions,
     *  Widen, and Expand. The header then holds the controls, so no pill
     *  floats over the render. */
    header?: Snippet<[pill: Snippet<[Snippet]>, controls: Snippet<[Snippet]>]>;
    /** Shown in place of the default skeleton until the render loads. */
    loading?: Snippet;
    /** Let a pane render use all available height while transcript, task, and
     *  document renders continue to size themselves to their content. */
    fillAvailable?: boolean;
    expandable?: boolean;
    /** Hold the iframe back until the frame is near the viewport. A document or
     *  transcript full of renders then costs one frame per render the reader
     *  actually reaches. Once mounted it stays mounted. */
    lazy?: boolean;
    /** Bumping this is the only thing that re-creates the iframe: a retry or an
     *  explicit reload. Theme messages update the palette without reloading the document. */
    reloadKey?: number;
    onError?: () => void;
    /** Where Expand goes on a touch client: the fullscreen overlay duplicates
     *  a work's own mobile surface and can trap the reader in it, so a render
     *  that HAS a work opens the work instead. A render with no work — an
     *  ephemeral HTML block — has nowhere else to go and keeps the overlay. */
    onExpandOnTouch?: () => void;
    /* The two props below exist for one reason: a Tiptap node view is mounted
       with `mount()`, outside the component tree, so neither the settings
       context nor the app's tooltip provider is reachable from it. Those
       callers hand the theme in and ask for plain titles instead. */
    isDark?: boolean;
    tooltips?: boolean;
    /** HTML someone other than the user can influence (a review lens): no
     *  network, no popups, no forms, no downloads. */
    isolated?: boolean;
    /** Makes the frame an app frame (docs/plans/apps.md §9): the network hosts
     *  the app may reach, and what runs its calls on the host. `call` answers
     *  the host's `{ "value": ... }` as JSON text. Without it the frame is a
     *  plain artifact frame and relays no calls. `desktop` is given only in a
     *  desktop app window (docs/plans/app-desktop-capabilities.md). */
    app?: { network: readonly string[]; call(name: string, argumentsJson: string): Promise<string>; desktop?: AppFrameDesktop };
    /** Rises when the app's data changed on the host. The frame tells the UI,
     *  so its queries run again. */
    dataVersion?: number;
    /** Heights a host stored for this render by frame width: the frame starts
     *  at the one for its width, so an opening conversation does not wait for
     *  the render. A height it measures is sent back through `report`. */
    storedSizes?: StoredFrameSizes;
  }

  let {
    html,
    heightKey,
    children,
    actions,
    header,
    loading,
    fillAvailable = false,
    expandable = true,
    lazy = true,
    reloadKey = 0,
    onError,
    isDark,
    tooltips = true,
    onExpandOnTouch,
    isolated = false,
    app,
    dataVersion = 0,
    storedSizes,
  }: Props = $props();

  // The caller decides: a frame that shows an app is an app frame. An app is
  // an application, not a document: its frame is a window of a fixed size (all
  // of a pane, a fixed height elsewhere) and the UI scrolls inside it, so it
  // reports no height.
  const isApp = $derived(app !== undefined && !isolated);
  const appNetwork = $derived(isApp ? (app?.network ?? []) : null);
  const appDesktop = $derived(isApp ? app?.desktop : undefined);

  // A caller is either inside the component tree or outside it for its whole
  // life, so this choice is made once and never re-made.
  const settings = untrack(() => isDark) === undefined ? getSettingsContext() : null;
  // Theme updates are messages: assigning srcdoc would reset live state.
  const dark = $derived(isDark ?? settings!.isDark);

  // Built when the frame mounts, not before: a frame still waiting for the
  // viewport needs only its placeholder.
  const srcdoc = $derived(html === undefined ? null : wrapSandboxSrcdoc(html, untrack(() => dark), isolated, appNetwork ? { network: appNetwork, desktop: appDesktop !== undefined } : undefined));

  let frameResult = $state<{ srcdoc: string; reloadKey: number; failed: boolean } | null>(null);
  const frameSettled = $derived(frameResult !== null && frameResult.srcdoc === srcdoc && frameResult.reloadKey === reloadKey);
  let iframeEl = $state<HTMLIFrameElement | null>(null);
  // A frame mounted outside the component tree (a Tiptap node view) has no
  // workspace and no keybindings: its links leave for the browser, and it
  // passes on no shortcuts.
  const workspace = hasSurfaceContext() ? getSurfaceContext().workspace : null;
  const shortcutChords = $derived(settings ? renderShortcutChords(settings.keybindings, isMac) : []);
  function syncShortcuts() {
    iframeEl?.contentWindow?.postMessage({ type: "solus-artifact-shortcuts", chords: shortcutChords }, "*");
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
    // Let the host's CSS theme settle before reading its computed palette.
    void tick().then(() => { if (!cancelled) syncTheme(); });
    return () => { cancelled = true; };
  });

  let frameEl = $state<HTMLDivElement | null>(null);
  const rememberedHeight = untrack(() => {
    const key = heightKey ?? html;
    return key === undefined ? undefined : lastReportedHeight(key);
  });
  let contentHeight = $state(rememberedHeight ?? 120);
  // A frame with no remembered height grows when it reports one. Until then a
  // conversation that opens waits for it, if it is in view.
  let hasHeight = $state(rememberedHeight !== undefined);
  // Read by a resize observer once the frame is laid out, before it paints:
  // the stored height for this width is the one the first frame shows.
  let frameWidth = $state(0);
  const storedHeight = $derived(hasHeight ? undefined : storedHeightAt(storedSizes?.heights, frameWidth));
  const frameHeight = $derived(storedHeight ?? contentHeight);
  $effect(() => {
    if (!hasHeight && storedHeight === undefined && !isApp && html !== undefined && frameEl) return holdFrameHeight(frameEl);
  });
  let expanded = $state(false);

  // In a conversation a render can grow past the reading column into the
  // pane's gutters. The choice belongs to the conversation, so it survives
  // the row unmounting as the reader scrolls past it.
  const origin = getHtmlBlockOrigin();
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
  // Inline content width, captured the moment we expand. Fullscreen pins the
  // iframe to this width and scales the whole render up with a CSS transform, so
  // the result is a true zoom of the inline layout rather than a reflow.
  let nativeWidth = $state(0);
  // Inner size of the fullscreen overlay, tracked while expanded so the zoom
  // factor follows window resizes.
  let avail = $state({ w: 0, h: 0 });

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
      // The margin must apply to the frame's own scroller: against the page,
      // the scroller clips the frame and it only counts as intersecting once
      // it is on screen. Wider than the transcript's 600px overscan, so a
      // frame starts loading as its row mounts and has reported its height
      // before the reader reaches it. A frame that grows on screen moves what
      // the reader sees.
      // A transcript frame names its scroller by marker: walking up with
      // getComputedStyle forced a style recalculation for each frame mounted.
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
      // Zero is "not laid out yet", not a height: Chromium throttles an
      // off-screen cross-origin frame, which is exactly where a frame now
      // loads. Taking it collapsed the frame above the reader and grew it
      // back a moment later.
      if (!parsed.success || parsed.data.h <= 0) return;
      // ceil (no additive buffer) keeps the height a stable fixed point. Any
      // positive padding feeds back forever for renders whose body tracks the
      // viewport (min-height:100vh, html/body{height:100%}): the taller frame
      // makes the body taller, which reports taller, which we pad again — the
      // perpetual creep that read as a resize stutter. Fullscreen keeps the
      // iframe pinned to its inline width, so the reported height stays the
      // inline content height even while expanded.
      contentHeight = Math.max(40, Math.ceil(parsed.data.h));
      hasHeight = true;
      const key = heightKey ?? html;
      if (key !== undefined) rememberReportedHeight(key, contentHeight);
      // An expanded or widened frame is not at the reply column's width.
      if (!expanded && !isWide && frameWidth > 0) storedSizes?.report?.(frameWidth, contentHeight);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  // An app's call. It is answered for this frame's own UI only.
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
    window.addEventListener("message", onCall);
    return () => window.removeEventListener("message", onCall);
  });

  // A desktop app window's events for the app's page: a shortcut press, a
  // focus change, a notification's route.
  $effect(() => appDesktop?.subscribe(({ event, detail }) => {
    iframeEl?.contentWindow?.postMessage({ type: "solus-app-event", event, detail }, "*");
  }));

  // The app's data changed on the host. A frame that has not loaded yet runs
  // its queries when it does, so it needs no message.
  let postedDataVersion = untrack(() => dataVersion);
  $effect(() => {
    if (dataVersion === postedDataVersion) return;
    postedDataVersion = dataVersion;
    if (isApp) iframeEl?.contentWindow?.postMessage(APP_DATA_CHANGED_MESSAGE, "*");
  });

  // A link click or a shortcut the render passes on. The page can post either
  // at any time, so each must come from this frame while it has focus and the
  // reader has just acted in it.
  $effect(() => {
    function onInput(e: MessageEvent) {
      const frame = iframeEl;
      if (!frame || e.source !== frame.contentWindow) return;
      if (document.activeElement !== frame || navigator.userActivation?.isActive === false) return;
      const link = isolated ? null : artifactLinkMessageSchema.safeParse(e.data);
      if (link?.success) return openRenderLink(link.data.url, workspace);
      const key = artifactKeyMessageSchema.safeParse(e.data);
      if (!key.success || !isRenderShortcut(shortcutChords, key.data)) return;
      // Replayed on the frame element, so it bubbles to the app's keybinding
      // dispatcher as the reader's own key would.
      const { code, key: keyName, metaKey, ctrlKey, altKey, shiftKey, repeat } = key.data;
      frame.dispatchEvent(new KeyboardEvent("keydown", {
        code, key: keyName, metaKey, ctrlKey, altKey, shiftKey, repeat, bubbles: true, cancelable: true,
      }));
    }
    window.addEventListener("message", onInput);
    return () => window.removeEventListener("message", onInput);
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
      // Capture the inline width before the frame goes fixed and the iframe's
      // width:100% would resolve against the larger overlay instead.
      nativeWidth = iframeEl?.offsetWidth ?? 0;
      expanded = true;
    }
  }

  $effect(() => {
    if (handsOffOnTouch) expanded = false;
  });

  // The frame element IS the fixed overlay, so its client box is exactly the
  // space the zoomed render may fill. Observe it while expanded so the scale
  // recomputes on window resize.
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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const colorScheme = $derived(dark ? "dark" : "light");
  // A render is as tall as its content, and zooms when expanded. An app's
  // window is sized by the stylesheet alone.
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

<!-- The frame element is never re-created or moved between collapsed and
     expanded: expand only toggles a position:fixed class, so the iframe keeps
     all live state (no remount/reload). -->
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
        class:invisible={!frameSettled || frameResult?.failed}
        class:animates-height={frameSettled && !isApp}
        class:is-app={isApp}
        class:fill-available={fillAvailable}
        data-testid="artifact-iframe"
        sandbox={isolated ? "allow-scripts" : isApp ? "allow-scripts allow-forms allow-modals allow-downloads" : "allow-scripts allow-popups allow-forms allow-modals allow-downloads"}
        allow={appDesktop ? "clipboard-write; microphone *; camera *; display-capture *" : "clipboard-write"}
        style="color-scheme:{colorScheme};{frameSize}"
        onload={() => {
          frameResult = { srcdoc: srcdoc ?? "", reloadKey, failed: false };
          syncTheme();
          syncShortcuts();
        }}
        onerror={() => {
          frameResult = { srcdoc: srcdoc ?? "", reloadKey, failed: true };
          hasHeight = true;
          onError?.();
        }}
        {srcdoc}
      ></iframe>
    {/key}
    {#if !frameSettled && loading}
      <div class="absolute inset-0 overflow-hidden bg-(--solus-container-bg)">
        {@render loading()}
      </div>
    {:else if !frameSettled}
      <!-- The frame has no fill, so a filled skeleton flashed a box before
           the render. Hold the height empty until the render lands. -->
      <div class="absolute inset-0" role="status" aria-busy="true" aria-label="Loading artifact"></div>
    {:else if frameResult?.failed}
      <div class="absolute inset-0 grid place-items-center text-sm text-destructive" role="alert">
        This artifact could not be rendered.
      </div>
    {/if}
  {:else if html !== undefined}
    <!-- Reserves the frame's resting height so a scroll past an unmounted
         render does not jump when the iframe lands. -->
    <div class="artifact-placeholder" style={isApp ? undefined : `height:${frameHeight}px`}></div>
  {/if}

  <!-- With a header, the controls are in its row. An expanded frame covers
       that row, so it keeps them over the render. -->
  {#if (!header || expanded) && (children || (frameSettled && !frameResult?.failed)) && (actions || expandable || sideRoom > 0)}
    <div class="artifact-actions">
      {@render frameActions()}
    </div>
  {/if}
</div>

<style>
  .artifact-frame {
    position: relative;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    /* No border, no fill, no radius: the frame itself is invisible. The
       injected Solus palette lets the render's own markup match the app, so it
       reads as embedded content rather than a card dropped into the
       conversation. A radius here would clip content drawn at the corners. */
    border: 0;
    background: transparent;
  }

  /* Widened past the reading column; the width and margins are inline. */
  .artifact-frame.is-wide {
    max-width: none;
  }

  /* In a flex column (the artifact pane), the frame and its iframe grow to
     the free height; the iframe never goes below its content height. */
  .artifact-frame.fill-available {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 100%;
  }

  /* An app is a window, not a document: a fixed height where it sits among
     other content (a conversation, a document, a history view), and all of
     the pane that holds it. Its page scrolls inside. */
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
  }

  .artifact-iframe.is-app.fill-available {
    flex: 1 1 0;
    min-height: 0;
  }

  .artifact-frame.expanded {
    position: fixed;
    inset: 2.5rem;
    z-index: 60;
    /* Fullscreen sits on a readable surface so renders with transparent areas
       stay legible above the dimmed backdrop. The zoomed iframe is centered in
       this box; `safe` keeps the top/left reachable if it ever overflows. */
    display: flex;
    align-items: safe center;
    justify-content: safe center;
    overflow: auto;
    background: var(--solus-container-bg);
    border: 0.0625rem solid var(--solus-tool-border);
    border-radius: 1rem;
    box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.45);
  }

  /* Expand uses position:fixed to fill the viewport, but the frame's ancestors
     (.cv-list rows and .tab-slot) carry content-visibility:auto — its paint
     containment would otherwise make them the containing block and clip the
     "fullscreen" frame inside the message row. Releasing containment only on the
     specific ancestors holding the expanded frame lets it reach the viewport
     without reparenting the iframe (which would reload it and lose live state). */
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
    /* The page inside lays out at the frame width rounded to a whole pixel,
       which can be up to 0.5px wider than the frame. The frame then cut off
       whatever the page drew at its right edge, such as a card's border.
       A whole-pixel width makes the page exactly as wide as the frame. */
    width: round(down, 100%, 1px);
    border: 0;
    background: transparent;
    /* Zoom from the center when fullscreen scales it up. */
    transform-origin: center center;
  }

  /* Animate height changes so the frame growing/shrinking in response to an
     interaction (content reflow inside the render) glides instead of
     snapping — the jitter the user saw. contentHeight is a stable fixed
     point, so this only smooths the transition between settled heights. The
     first height lands while the frame is still loading and hidden: animating
     it only stretched the transcript for 180ms around the reader. */
  .artifact-iframe.animates-height {
    transition: height 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .artifact-iframe.fill-available {
    flex-grow: 1;
    min-height: 100%;
  }

  .artifact-frame.expanded .artifact-iframe {
    /* Fullscreen pins width and scales via transform — no height to animate. */
    transition: none;
  }

  /* An expanded app fills the overlay at its real size: a zoomed window would be an app one cannot read. */
  .artifact-frame.expanded .artifact-iframe.is-app {
    width: 100%;
    height: 100%;
  }

  @media (prefers-reduced-motion: reduce) {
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
    /* One pill: the cluster carries the border and the fill, and each action
       is a glyph inside it. */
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

  /* In a header row: always shown, in the flow, and with no blur, because
     nothing is under it. */
  .artifact-actions.is-inline {
    position: static;
    flex-shrink: 0;
    align-items: center;
    opacity: 1;
    transform: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  /* `:global` so a caller's own action button, handed in through the `actions`
     snippet, wears the same chrome as the frame's Expand. */
  /* An action whose snippet rendered nothing leaves no empty pill. */
  .artifact-actions:not(:has(> *)) {
    display: none;
  }

  /* Quiet at rest: no shadow, no border, and a muted glyph, so the pill sits
     over a render's own header without competing with it. */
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

  /* A labelled action (a file preview's Save) needs room for its word. */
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

  /* A phone has no hover pass that can reveal these controls before the iframe
     takes the tap. Keep them present and large enough to operate directly. */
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

<script lang="ts">
  import { setClientShellContext } from "../../../contexts/app/client-shell.svelte";
  import { KeybindingsContext, setKeybindingsContext } from "../../../lib/keybindings/dispatcher.svelte";
  import TranscriptPane from "../TranscriptPane.svelte";
  import { ConversationViewState } from "../lib/conversation-view-state.svelte";
  import { TranscriptView } from "../lib/transcript-view.svelte";
  import type { Turn } from "../lib/turns";

  interface HarnessConfig { total: number; initial: number; delayMs: number; estimateScale: number; rowCostMs: number; splitTurns: boolean }
  const config: HarnessConfig = { total: 400, initial: 10, delayMs: 40, estimateScale: 1, rowCostMs: 0, splitTurns: false, ...(globalThis as never as { __harnessConfig?: Partial<HarnessConfig> }).__harnessConfig };

  function random(seed: number): number {
    const x = Math.sin(seed * 9301 + 49297) * 233280;
    return x - Math.floor(x);
  }
  const trueHeights: number[] = [];
  for (let i = 0; i < config.total; i++) {
    const r = random(i + 1);
    trueHeights.push(i === config.total - 1 ? 2600 : Math.round(r < 0.3 ? 80 + r * 400 : r < 0.8 ? 300 + r * 1200 : 1500 + r * 2500));
  }
  const indexOf = (id: string) => Number(id.slice(id.startsWith("turn-head-") ? 10 : 1));
  const heightOf = (id: string) => id.startsWith("turn-head-") ? Math.round(trueHeights[indexOf(id)] / 2) : trueHeights[indexOf(id)];
  function loadedTurns(from: number): Turn[] {
    const list = Array.from({ length: config.total - from }, (_, k) => cached(from + k));
    if (config.splitTurns && from > 0) list[0] = makeTurn(from, true);
    return list;
  }
  const turnCache = new Map<number, Turn>();
  function cached(i: number): Turn {
    let turn = turnCache.get(i);
    if (!turn) turnCache.set(i, (turn = makeTurn(i)));
    return turn;
  }
  function makeTurn(i: number, head = false): Turn {
    const length = Math.round(trueHeights[i] * (head ? 0.5 : 1) * config.estimateScale * (0.4 + random(i + 7919) * 1.6) * 96 / 21);
    return {
      id: head ? `turn-head-${i}` : `t${i}`, lead: null, body: [], visibleWhenCollapsed: [],
      tail: [{ kind: "assistant", message: { content: "x".repeat(Math.min(length, 20000)) } }],
      images: [], tools: [], live: false, end: null, startedAt: 0,
    } as never as Turn;
  }

  let start = $state(config.total - config.initial);
  let turns = $state.raw<Turn[]>(loadedTurns(config.total - config.initial));
  let loads = $state(0);
  const fake = { get turns() { return turns; }, segments: [], messageTurns: new Map<string, string>() };

  setClientShellContext({ hasProjectPanel: false } as never);
  setKeybindingsContext(new KeybindingsContext());
  const viewState = new ConversationViewState();
  const view = new TranscriptView({
    viewState,
    conversationId: () => "harness",
    transcripts: () => [fake as never],
    messages: () => [],
    visibleMessages: () => [],
    isVisible: () => true,
    isWaitingForHistory: () => false,
    hasOlder: () => start > 0,
    loadOlder: async (turnLimit) => {
      await new Promise((resolve) => setTimeout(resolve, config.delayMs));
      const from = Math.max(0, start - turnLimit);
      turns = loadedTurns(from);
      start = from;
      loads++;
    },
    loadAllOlder: async () => {},
    returnFocus: () => {},
  });
  view.openWhenReady();

  const offsets: number[] = [0];
  for (let i = 0; i < config.total; i++) offsets.push(offsets[i] + trueHeights[i] + 16);

  function place() {
    const scroll = view.scroll;
    if (!scroll) return null;
    const bounds = scroll.getBoundingClientRect();
    const probe = bounds.top + 60;
    let found: { index: number; offset: number } | null = null;
    let mounted = 0;
    let covered = 0;
    for (const row of scroll.querySelectorAll<HTMLElement>("[data-transcript-turn-id]")) {
      mounted++;
      const rect = row.getBoundingClientRect();
      covered += Math.max(0, Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top));
      const id = row.dataset.transcriptTurnId!;
      if (rect.top <= probe && rect.bottom > probe) found = { index: indexOf(id), offset: probe - rect.top + trueHeights[indexOf(id)] - heightOf(id) };
    }
    return {
      scrollTop: Math.round(scroll.scrollTop), scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight,
      truePosition: found ? Math.round(offsets[found.index] + found.offset) : null,
      turn: found?.index ?? null, mounted, coveredRatio: +(covered / bounds.height).toFixed(2),
      start, loads, loading: view.older.loading, following: view.follower?.isFollowing ?? null, pending: view.arrival.pending,
      skeletonVisible: (() => { const s = scroll.querySelector('[aria-label="Loading earlier messages"]'); if (!s) return false; const r = s.getBoundingClientRect(); return r.bottom > bounds.top && r.top < bounds.bottom; })(),
    };
  }

  interface Sample { t: number; wheel: number; state: ReturnType<typeof place> }
  async function fling(deltas: number[]): Promise<Sample[]> {
    const scroll = view.scroll!;
    const samples: Sample[] = [];
    const began = performance.now();
    let wheel = 0;
    for (const delta of deltas) {
      if (delta !== 0) {
        scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: delta, bubbles: true }));
        const before = scroll.scrollTop;
        scroll.scrollTop = before + delta;
        wheel += scroll.scrollTop - before;
      }
      await new Promise(requestAnimationFrame);
      samples.push({ t: Math.round(performance.now() - began), wheel: Math.round(wheel), state: place() });
    }
    return samples;
  }
  function burn(): string {
    const until = performance.now() + config.rowCostMs;
    while (performance.now() < until) { /* models the cost of a row mount */ }
    return "";
  }
  async function glide(velocity: number, decayMs: number, durationMs: number): Promise<Sample[]> {
    const scroll = view.scroll!;
    const samples: Sample[] = [];
    const began = performance.now();
    let last = began;
    let wheel = 0;
    for (;;) {
      const now = performance.now();
      const elapsed = now - began;
      if (elapsed > durationMs) break;
      const speed = velocity * Math.exp(-elapsed / decayMs);
      const delta = speed * (now - last);
      last = now;
      if (Math.abs(delta) >= 0.5) {
        scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: delta, bubbles: true }));
        const before = scroll.scrollTop;
        scroll.scrollTop = before + delta;
        wheel += scroll.scrollTop - before;
      }
      await new Promise(requestAnimationFrame);
      samples.push({ t: Math.round(performance.now() - began), wheel: Math.round(wheel), state: place() });
    }
    return samples;
  }
  (globalThis as never as { __harness: object }).__harness = { place, fling, glide, view, viewState, trueHeights, offsets, config };
</script>

<div class="flex flex-col" style="height:800px;width:900px;--solus-reading-max:760px">
  <TranscriptPane {view} transcriptId="harness" findLabel="Find" hasFocus={false} bottomInset="120px">
    {#snippet children(turn: Turn)}
      {@const height = heightOf(turn.id)}
      <div style:height="{height}px" style="outline:1px solid #8884;overflow:hidden">
        <div style="height:24px;font:12px monospace">{turn.id} · {height}px{burn()}</div>
        {#each { length: Math.floor((height - 24) / 60) } as _, block}
          <p style="height:60px;margin:0;font:12px monospace;opacity:.6">{turn.id} block {block}</p>
        {/each}
      </div>
    {/snippet}
  </TranscriptPane>
</div>

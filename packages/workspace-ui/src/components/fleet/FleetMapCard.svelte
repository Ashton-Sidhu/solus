<script lang="ts">
  import { CircleArrowUp, Play, Plus } from "@lucide/svelte";
  import { serverUpdateStepLine } from "@solus/client-core/server-update-steps";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import FleetLoadRing from "./FleetLoadRing.svelte";
  import HostStateIcon from "./HostStateIcon.svelte";
  import { CARD_HEIGHT, toneOf, type FleetMachine, type Point } from "./lib/fleet-model";

  /** One host as a card on the map: its OS logo in a CPU ring, its name, its
   *  state as an icon, and its latency. `at` is the card's center and `width` its
   *  width, both in percent of the map. `data-host-id` names the host to the
   *  map's context menu, its keys, and a drop. A click selects it, a click on the
   *  selected card opens it, and Shift-click adds it to the hosts picked for an
   *  introduction. The
   *  outline repeats its state without color: dashed when it does not answer,
   *  dotted while it reconnects. A host with a release to install shows the
   *  update icon beside its name. While Solus updates it, the ring fills with
   *  the update and the line under the name says the step, and the outline
   *  stays calm: the restart takes the host away on purpose. The handle beside a host of yours drags onto
   *  another host to introduce the two. */
  interface Props {
    machine: FleetMachine;
    at: Point;
    width: number;
    /** Find names other hosts. */
    isDimmed: boolean;
    /** Another host is selected or pointed at, and this one is not next to it. A picked or selected host never steps back, so its outline stays clear. */
    isFaded: boolean;
    isSelected: boolean;
    isPicked: boolean;
    /** The one host of the map that Tab reaches. */
    isCurrent: boolean;
    /** A host of yours that this device can introduce: it shows the handle. */
    canIntroduce: boolean;
    /** While a handle is dragged over it: whether the drop would introduce. */
    dropState: "ok" | "no" | null;
    /** Its handle is being dragged: the handle stays, and a ring marks where the line starts. */
    isDragSource: boolean;
    onPoint: (serverId: string | null) => void;
    onSelect: (serverId: string, isAdding: boolean) => void;
    onStart: (serverId: string) => void;
    onHandleDown: (event: PointerEvent, serverId: string) => void;
  }

  let { machine, at, width, isDimmed, isFaded, isSelected, isPicked, isCurrent, canIntroduce, dropState, isDragSource, onPoint, onSelect, onStart, onHandleDown }: Props = $props();

  // An update restarts the host; that is not a problem to show.
  const tone = $derived(machine.update ? "ok" : toneOf(machine.state));
  const stateLabel = $derived(machine.update ? serverUpdateStepLine(machine.update) : machine.problem?.label ?? machine.state);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  data-host-id={machine.serverId}
  onmouseenter={() => onPoint(machine.serverId)}
  onmouseleave={() => onPoint(null)}
  class="group absolute z-10 flex -translate-1/2 items-center gap-2.5 rounded-xl border bg-card pr-3 pl-2 shadow-[0_1px_2px_-1px_rgb(0_0_0/0.08),0_2px_6px_-2px_rgb(0_0_0/0.06)] transition-opacity duration-300 motion-reduce:transition-none dark:shadow-none forced-colors:border-[CanvasText]
    {tone === 'bad' ? 'border-dashed border-(--solus-status-error)/55' : tone === 'warn' ? 'border-dotted border-(--warning)/60' : 'border-border/60'}
    {isSelected || isDragSource ? 'ring-2 ring-foreground/70' : ''}
    {isPicked && !dropState ? 'outline-2 outline-offset-2 outline-dashed outline-foreground' : ''}
    {dropState === 'ok' ? 'outline-2 outline-offset-2 outline-(--success)' : dropState === 'no' ? 'outline-2 outline-offset-2 outline-dashed outline-(--solus-status-error)' : ''}
    hover:border-foreground/25"
  style:left="{at.x}%"
  style:top="{at.y}%"
  style:width="{width}%"
  style:height="{CARD_HEIGHT}rem"
  style:opacity={isDimmed ? 0.35 : isFaded ? 0.45 : tone === "off" ? 0.75 : 1}
>
  <FleetLoadRing cpu={machine.cpu} {tone} updateProgress={machine.update?.fraction}>
    <HostOperatingSystemIcon os={machine.os} cloud={machine.isCloud} size={13} />
  </FleetLoadRing>
  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
    <div class="flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        data-fleet-stop
        tabindex={isCurrent ? 0 : -1}
        aria-pressed={isSelected}
        aria-label="{machine.label}, {stateLabel}{machine.hasUpdate ? ', update available' : ''}{isPicked ? ', picked' : ''}"
        onclick={(event) => onSelect(machine.serverId, event.shiftKey)}
        onfocus={() => onPoint(machine.serverId)}
        onblur={() => onPoint(null)}
        class="min-w-0 truncate text-left text-[0.8125rem] font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
      >
        {machine.label}
      </button>
      {#if machine.hasUpdate}<span class="ml-auto"><HostStateIcon state="update" size={12} /></span>{/if}
    </div>
    <div class="flex min-w-0 items-center gap-1.5">
      {#if machine.update}
        <span title={stateLabel} class="inline-flex min-w-0 items-center gap-1 text-chrome-dense font-medium tabular-nums text-(--solus-status-running)">
          <CircleArrowUp size={13} class="shrink-0" /><span class="truncate">{machine.update.current}</span>
        </span>
      {:else if machine.state === "stopped" && machine.hasManagedCompute}
        <button
          type="button"
          tabindex="-1"
          aria-label={`Start ${machine.label}`}
          title="Start"
          onclick={() => onStart(machine.serverId)}
          class="relative z-10 inline-flex items-center text-chrome-dense text-(--solus-text-secondary) hover:text-foreground"
        >
          <Play size={11} />
        </button>
      {:else}
        <HostStateIcon state={machine.state} label={machine.problem?.label} count={machine.state === "running" ? machine.sessions : undefined} />
      {/if}

      {#if machine.latencyMs !== null}
        <span class="ml-auto shrink-0 text-[0.6875rem] whitespace-nowrap text-muted-foreground tabular-nums">{machine.latencyMs} ms</span>
      {/if}
    </div>
  </div>
  {#if canIntroduce}
    <!-- The handle sits on the outer edge, where the lines between your hosts arrive. The keyboard uses the host's menu instead. -->
    <button
      type="button"
      tabindex="-1"
      data-handle-side="left"
      aria-label="Drag onto another host to introduce {machine.label} to it, or onto a found machine to add it"
      title="Drag onto another host to introduce them, or onto a found machine to add it"
      onpointerdown={(event) => onHandleDown(event, machine.serverId)}
      class="absolute top-1/2 -left-2.5 z-20 grid size-5 -translate-y-1/2 cursor-crosshair touch-none place-items-center rounded-full border border-border bg-card text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:text-foreground motion-reduce:transition-none pointer-coarse:opacity-100
        {isSelected || isDragSource ? 'opacity-100' : ''}"
    ><Plus size={11} /></button>
  {/if}
</div>

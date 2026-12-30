<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { ArrowUpRight, Bot, CircleArrowUp, Link2, Play, Plus, RefreshCw, RotateCw, Square, Trash2 } from "@lucide/svelte";
  import { serversStore } from "../../contexts";
  import * as ContextMenu from "../ui/context-menu";
  import HostMenuList from "../servers/HostMenuList.svelte";
  import { hostOptionForId } from "../servers/lib/host-options";
  import type { FleetMachine } from "./lib/fleet-model";
  import { HOST_MENU_ACCESS_ITEMS, type HostMenuAccessAction } from "./lib/host-menu";

  interface Props {
    x: number;
    y: number;
    machine: FleetMachine;
    candidates: FleetMachine[];
    onIntroduce: (targetId: string) => void;
    onAsk: () => void;
    onOpen: () => void;
    onNewSession: () => void;
    onConnectApps: () => void;
    onCopyMcpAddress: () => void;
    onOpenSharing: () => void;
    onRetry: () => void;
    onStart: () => void;
    onStop: () => void;
    onRestart: () => void;
    onUpdate: () => void;
    onRemove: () => void;
    onClose: () => void;
  }

  let { x, y, machine, candidates, onIntroduce, onAsk, onOpen, onNewSession, onConnectApps, onCopyMcpAddress, onOpenSharing, onRetry, onStart, onStop, onRestart, onUpdate, onRemove, onClose }: Props = $props();

  const answers = $derived(machine.state === "running" || machine.state === "idle");
  const canRetry = $derived(machine.state === "unreachable");
  const canStart = $derived(machine.state === "stopped" && machine.hasManagedCompute);
  const canStopOrRestart = $derived(machine.hasManagedCompute && machine.state !== "stopped" && machine.state !== "starting");

  const accessActions: Record<HostMenuAccessAction, () => void> = $derived({
    "connect-apps": onConnectApps,
    "copy-mcp-address": onCopyMcpAddress,
    "sharing-access": onOpenSharing,
  });

  function select(action: () => void): void {
    action();
    onClose();
  }
</script>

<ContextMenu.Root
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <ContextMenu.PointTrigger {x} {y} />
  <ContextMenu.Content class="min-w-44">
    <ContextMenu.Item onSelect={() => select(() => hostDisplay.toggle("pinned", machine.serverId))}>{hostDisplay.has("pinned", machine.serverId) ? "Unpin host" : "Pin host"}</ContextMenu.Item>
    <ContextMenu.Item onSelect={() => select(() => hostDisplay.toggle("hidden", machine.serverId))}>Hide host</ContextMenu.Item>
    <ContextMenu.Item onSelect={() => select(onAsk)}>
      <Bot />
      Ask an agent
    </ContextMenu.Item>
    <ContextMenu.Item onSelect={() => select(onOpen)}>
      <ArrowUpRight />
      Open host
    </ContextMenu.Item>
    <ContextMenu.Item disabled={!answers} onSelect={() => select(onNewSession)}>
      <Plus />
      New session
    </ContextMenu.Item>
    {#each HOST_MENU_ACCESS_ITEMS as item (item.action)}
      {@const Icon = item.icon}
      <ContextMenu.Item disabled={item.needsAnswer && !answers} onSelect={() => select(accessActions[item.action])}>
        <Icon />
        {item.label}
      </ContextMenu.Item>
    {/each}
    {#if candidates.length}
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger>
          <Link2 />
          Introduce to
        </ContextMenu.SubTrigger>
        <ContextMenu.SubContent class="w-72 max-w-[calc(100vw-1rem)] overflow-hidden p-0">
          <HostMenuList
            label="Introduce to"
            options={candidates.map((candidate) => hostOptionForId(candidate.serverId, candidate.label, serversStore))}
            selected={[]}
            onSelect={(id) => select(() => onIntroduce(id))}
          />
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    {/if}
    {#if canRetry || canStart || canStopOrRestart || machine.hasUpdate}
      <ContextMenu.Separator />
      {#if canRetry}
        <ContextMenu.Item onSelect={() => select(onRetry)}>
          <RefreshCw />
          Retry
        </ContextMenu.Item>
      {/if}
      {#if canStart}
        <ContextMenu.Item onSelect={() => select(onStart)}>
          <Play />
          Start
        </ContextMenu.Item>
      {/if}
      {#if canStopOrRestart}
        <ContextMenu.Item onSelect={() => select(onRestart)}>
          <RotateCw />
          Restart
        </ContextMenu.Item>
        <ContextMenu.Item onSelect={() => select(onStop)}>
          <Square />
          Stop
        </ContextMenu.Item>
      {/if}
      {#if machine.hasUpdate}
        <ContextMenu.Item onSelect={() => select(onUpdate)}>
          <CircleArrowUp />
          Update
        </ContextMenu.Item>
      {/if}
    {/if}
    {#if !machine.isThisDevice}
      <ContextMenu.Separator />
      <ContextMenu.Item variant="destructive" onSelect={() => select(onRemove)}>
        <Trash2 />
        {machine.hasManagedCompute ? "Delete" : "Remove"}
      </ContextMenu.Item>
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>

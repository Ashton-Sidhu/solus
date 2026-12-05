<script lang="ts">
  import type { SeatProvider } from "@solus/contracts/seats";
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { openAgentConnect } from "../../contexts/seats/agent-connection";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import { seatLabel } from "./lib/seat-copy";

  interface Props {
    serverId: string;
    provider: SeatProvider;
    sourceId: string;
  }

  let { serverId, provider, sourceId }: Props = $props();

  const label = $derived(`Connect ${seatLabel(provider)} to send`);

  function connect() {
    if (provider !== "antigravity" && !seatsStore.verificationFor(serverId, provider)) void seatsStore.connect(serverId, provider);
    openAgentConnect(sourceId);
  }
</script>

<button
  type="button"
  data-testid="connect-to-send-button"
  aria-label={label}
  onclick={connect}
  class="pointer-coarse:tap-area flex h-[1.875rem] min-w-0 items-center gap-2 overflow-hidden rounded-lg bg-foreground pr-3 pl-2.5 text-workspace-chrome text-background transition-[background-color,transform] duration-150 hover:bg-foreground/85 active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @max-[22rem]/composer:pr-2.5"
>
  <span class="flex shrink-0 items-center justify-center" aria-hidden="true">
    <ProviderMark mark={providerMark(provider)} size={14} transparent={provider !== "codex"} />
  </span>
  <span class="truncate font-medium @max-[22rem]/composer:hidden">{label}</span>
</button>

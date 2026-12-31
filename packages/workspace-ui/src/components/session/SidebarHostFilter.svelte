<script lang="ts">
  import { serversStore } from "../../contexts";
  import type { ServerItem } from "../../contexts/connections/servers.store.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import HostFilterGroup from "../servers/HostFilterGroup.svelte";
  import { allHostsOption, hostOptionOf } from "../servers/lib/host-options";
  import { hostFilterLabel, type HostFilterChange } from "./lib/host-filter";

  interface Props {
    hosts: readonly ServerItem[];
    showsHost: (serverId: string) => boolean;
    onChange: (change: HostFilterChange) => void;
  }
  let { hosts, showsHost, onChange }: Props = $props();

  const ALL_HOSTS = "all";
  const shownHosts = $derived(hosts.filter((host) => showsHost(host.id)));
  const allShown = $derived(shownHosts.length === hosts.length);
</script>

<DropdownMenu.Separator class="shrink-0" />
<HostFilterGroup
  label="Hosts"
  valueLabel={hostFilterLabel(shownHosts.map((host) => host.label), hosts.length)}
  options={[allHostsOption(ALL_HOSTS), ...hosts.map((host) => hostOptionOf(host, serversStore))]}
  selected={[...(allShown ? [ALL_HOSTS] : []), ...shownHosts.map((host) => host.id)]}
  multiple
  onSelect={(id) => onChange(id === ALL_HOSTS ? { allShown: !allShown } : { serverId: id, isShown: !showsHost(id) })}
/>

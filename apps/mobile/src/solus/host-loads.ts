import { useEffect, useState } from "react";
import type { HostFacts } from "@solus/client-core/host-facts";
import { keepEqual } from "@solus/client-core/keep-equal";
import type { HostLoad } from "@solus/contracts/host-resources";

import { solus } from "./runtime";

export interface HostLoadOfHost {
  readonly hostId: string;
  readonly label: string;
  readonly load: HostLoad;
}

/**
 * The machine load of each host this phone is connected to (docs/host-load-warnings.md).
 * Reading a host's `load` fact watches it while the connection is open; a drop
 * clears it, so a disconnected host's last reading never shows as current.
 * Upstream reads `hostPressure` from its server config; a Solus host sends it
 * as a host fact instead.
 */
export function useHostLoads(): { readonly loads: readonly HostLoadOfHost[]; readonly hostCount: number } {
  const [state, setState] = useState<{ loads: HostLoadOfHost[]; hostCount: number }>({ loads: [], hostCount: 0 });
  useEffect(() => {
    const watched = new Map<HostFacts, () => void>();
    const read = () => {
      const loads: HostLoadOfHost[] = [];
      const hosts = solus.registry.hosts();
      for (const host of hosts) {
        // Never dial a host only to read its load.
        if (solus.connections.readiness(host.id).readiness !== "ready") continue;
        const facts = solus.connections.connection(host.id)?.facts;
        if (!facts) continue;
        if (!watched.has(facts)) {
          watched.set(facts, facts.subscribe((key) => { if (key === "load") read(); }));
          facts.ensure("load");
        }
        const load = facts.value("load");
        if (load) loads.push({ hostId: host.id, label: host.label, load });
      }
      setState((previous) => keepEqual({ loads, hostCount: hosts.length }, previous));
    };
    const stops = [solus.connections.changes.subscribe(read), solus.registry.changes.subscribe(read)];
    read();
    return () => {
      for (const stop of stops) stop();
      for (const stop of watched.values()) stop();
    };
  }, []);
  return state;
}

import { useEffect, useState } from "react";
import type { HostFacts } from "@solus/client-core/host-facts";
import { keepEqual } from "@solus/client-core/keep-equal";
import type { HostLoad } from "@solus/contracts/host-resources";

import { solus } from "../../runtime";

export interface HostLoadOfHost {
  readonly hostId: string;
  readonly label: string;
  readonly load: HostLoad;
}

export function useHostLoads(): readonly HostLoadOfHost[] {
  const [hostLoads, setHostLoads] = useState<HostLoadOfHost[]>([]);
  useEffect(() => {
    const watched = new Map<HostFacts, () => void>();
    const read = () => {
      const loads: HostLoadOfHost[] = [];
      const hosts = solus.registry.hosts();
      for (const host of hosts) {
        if (solus.connections.readiness(host.id).readiness !== "ready") continue;
        const facts = solus.connections.connection(host.id)?.facts;
        if (!facts) continue;
        if (!watched.has(facts)) {
          watched.set(facts, facts.subscribe((key) => { if (key === "load") read(); }));
          facts.ensure("load");
        }
        const load = facts.value("load");
        if (load) loads.push({ hostId: host.id, label: solus.connections.nameOf(host.id) ?? host.id, load });
      }
      setHostLoads((previous) => keepEqual(loads, previous));
    };
    const stops = [solus.connections.changes.subscribe(read), solus.registry.changes.subscribe(read)];
    read();
    return () => {
      for (const stop of stops) stop();
      for (const stop of watched.values()) stop();
    };
  }, []);
  return hostLoads;
}

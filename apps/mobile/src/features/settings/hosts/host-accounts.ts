import { useEffect, useState } from "react";
import type { HostFacts } from "@solus/client-core/host-facts";
import { hostAccountText } from "@solus/client-core/host-account-text";
import { keepEqual } from "@solus/client-core/keep-equal";

import { solus } from "../../../runtime";

export interface HostAccountOfHost {
  readonly hostId: string;
  readonly label: string;
  readonly text: string;
}

export function useHostAccounts(): readonly HostAccountOfHost[] {
  const [hostAccounts, setHostAccounts] = useState<HostAccountOfHost[]>([]);
  useEffect(() => {
    const watched = new Map<HostFacts, () => void>();
    const read = () => {
      const accounts: HostAccountOfHost[] = [];
      for (const host of solus.registry.hosts()) {
        const isConnected = solus.connections.readiness(host.id).readiness === "ready";
        const facts = isConnected ? solus.connections.connection(host.id)?.facts : undefined;
        if (facts && !watched.has(facts)) {
          watched.set(facts, facts.subscribe((key) => { if (key === "account") read(); }));
          facts.ensure("account");
        }
        accounts.push({
          hostId: host.id,
          label: solus.connections.nameOf(host.id) ?? host.id,
          text: hostAccountText(facts?.get("account") ?? { state: "loading" }, isConnected && facts !== undefined),
        });
      }
      setHostAccounts((previous) => keepEqual(accounts, previous));
    };
    const stops = [solus.connections.changes.subscribe(read), solus.registry.changes.subscribe(read)];
    read();
    return () => {
      for (const stop of stops) stop();
      for (const stop of watched.values()) stop();
    };
  }, []);
  return hostAccounts;
}

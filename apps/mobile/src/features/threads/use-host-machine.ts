import { useCallback, useSyncExternalStore } from "react";
import type { HostFact } from "@solus/client-core/host-facts";
import type { StartInfo } from "@solus/contracts/types";
import { solus } from "../../runtime";

const LOADING: HostFact<StartInfo> = { state: "loading" };

export function useHostMachine(hostId: string | null | undefined): HostFact<StartInfo> {
  const connection = useSyncExternalStore(
    solus.connections.changes.subscribe,
    () => (hostId ? solus.connections.existing(hostId) : undefined),
  );
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!connection) return () => {};
      const unsubscribe = connection.facts.subscribe((key) => {
        if (key === "machine") notify();
      });
      connection.facts.ensure("machine");
      return unsubscribe;
    },
    [connection],
  );
  return useSyncExternalStore(subscribe, () => connection?.facts.get("machine") ?? LOADING);
}

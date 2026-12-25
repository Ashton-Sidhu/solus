import { useIsFocused } from "@react-navigation/native";
import { hostResourceMeters, resourceMeterTone, watchHostResources } from "@solus/client-core/host-resource-watch";
import { useListened } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Progress } from "../../../components/ui/Progress";
import { useAppActive } from "../../../lib/appState";
import { solus } from "../../../runtime";

export function HostResourceSection({ hostId }: { hostId: string }) {
  const gt = useGT();
  const focused = useIsFocused();
  const active = useAppActive();
  const connection = useListened(solus.connections.changes, () =>
    solus.connections.state(hostId)?.readiness === "ready" && solus.connections.may(hostId, "host.use")
      ? solus.connections.existing(hostId)
      : null,
  );
  const [meters, setMeters] = useState<ReturnType<typeof hostResourceMeters> | null>();
  useEffect(() => {
    setMeters(undefined);
    if (!connection || !focused || !active) return;
    return watchHostResources(connection.api, (sample) => setMeters(sample && hostResourceMeters(sample)));
  }, [connection, focused, active]);

  const labels = { cpu: gt("CPU"), memory: gt("Memory"), disk: gt("Disk") };
  return (
    <ListSection title={gt("Host resources")}>
      {!connection || meters === null ? (
        <ListRowLayout label={connection ? gt("Unavailable") : gt("Host unavailable")} />
      ) : (["cpu", "memory", "disk"] as const).map((kind) => {
        const meter = meters?.[kind];
        return (
          <ListRowLayout
            key={kind}
            label={labels[kind]}
            detail={meter?.value ?? "—"}
            meta={meter ? <Progress label={labels[kind]} value={meter.percent / 100} tone={resourceMeterTone(meter.percent)} /> : null}
          />
        );
      })}
    </ListSection>
  );
}

import { useState } from "react";
import { Alert } from "react-native";
import { serviceMachineDeletionText } from "@solus/client-core/known-host";
import { useListened } from "@solus-mobile/app/app-context";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { solus } from "../../../runtime";

export function ServiceMachineSection({ hostId }: { hostId: string }) {
  const host = useListened(solus.registry.changes, () => solus.registry.host(hostId));
  const [isKeeping, setKeeping] = useState(false);
  const machine = host?.uplink?.serviceMachine;
  if (!host || !machine) return null;
  return (
    <SettingsSection
      title="Service machine"
      footer={serviceMachineDeletionText(machine)}
    >
      <SettingsRow label="Made for" icon="server.rack" value={machine.serviceName} />
      {machine.canKeep ? (
        <SettingsRow
          label={isKeeping ? "Keeping…" : "Keep this machine"}
          icon="checkmark.circle"
          disabled={isKeeping}
          onPress={() => {
            setKeeping(true);
            void solus.account.keepHost(host)
              .then((kept) => {
                if (!kept) Alert.alert("Could not keep this machine");
              })
              .finally(() => setKeeping(false));
          }}
        />
      ) : null}
    </SettingsSection>
  );
}

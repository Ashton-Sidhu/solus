import { useCallback, useState, useSyncExternalStore } from "react";
import { Alert, View } from "react-native";
import { addressSharingText, canShareAddress } from "@solus/client-core/host-address-sharing";
import type { HostAvailability } from "@solus/client-core/host-availability";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { solus } from "../../../runtime";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";

export function HostAddressSharingRow({ hostId, availability }: { hostId: string; availability: HostAvailability | null }) {
  const connection = useHostConnection(solus.connections, hostId);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!connection) return () => {};
      const stop = connection.facts.subscribe((key) => {
        if (key === "addressSharing") notify();
      });
      connection.facts.ensure("addressSharing");
      return stop;
    },
    [connection],
  );
  const sharing = useSyncExternalStore(subscribe, () => connection?.facts.value("addressSharing"));
  const [isChanging, setIsChanging] = useState(false);
  if (!connection || !sharing || !availability || availability === "local-only") return null;
  const share = async (shared: boolean) => {
    if (isChanging) return;
    setIsChanging(true);
    try {
      connection.facts.set("addressSharing", await connection.api.hostAddressSharingSet({ shared }));
    } catch (error) {
      Alert.alert(
        shared ? "Could not share the address" : "Could not stop sharing the address",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setIsChanging(false);
    }
  };
  return (
    <View className="border-t border-border-subtle">
      <ListToggleRow
        label="Share this computer's address"
        description={sharing.error ?? addressSharingText(sharing)}
        value={sharing.answer === "shared"}
        disabled={isChanging || (sharing.answer !== "shared" && !canShareAddress(sharing))}
        onValueChange={(shared) => void share(shared)}
      />
    </View>
  );
}

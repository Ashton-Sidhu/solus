import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { View } from "react-native";

import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { solus } from "../../runtime";


const subscribe = (listener: () => void) => {
  const stops = [solus.settingsSync.changes.subscribe(listener), solus.personal.changes.subscribe(listener)];
  return () => {
    for (const stop of stops) stop();
  };
};

const isShown = () => solus.settingsSync.isShown;

export function SyncSettingsChoice(props: {
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const shown = useSyncExternalStore(subscribe, isShown);
  if (!shown) return null;
  return (
    <View
      collapsable={false}
      className="overflow-hidden rounded-[26px] border-continuous bg-grouped-card"
    >
      <ListToggleRow
        label={gt("Sync settings")}
        description={gt("Copy your settings to this host, and keep them the same on your hosts.")}
        disabled={props.disabled}
        value={props.value}
        onValueChange={props.onValueChange}
      />
    </View>
  );
}


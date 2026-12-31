import { useListened } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { useHostDisplay } from "../../lib/use-host-display";
import { solus } from "../../runtime";
import { hostRows } from "../layout/workspace/host-stores";

const NONE = "none";

/** The host whose settings a new host starts with. It follows the shown host until the person chooses. */
export function useSettingsSource(shownHostId?: string) {
  const [chosen, setChosen] = useState<{ readonly hostId: string | null } | null>(null);
  const suggested = useListened(solus.connections.changes, () =>
    solus.newHostSettings.defaultSource(shownHostId),
  );
  return {
    sourceId: chosen ? chosen.hostId : suggested,
    choose: (hostId: string | null) => setChosen({ hostId }),
  };
}

export type SettingsSource = ReturnType<typeof useSettingsSource>;

export function UseSettingsFrom(props: {
  readonly source: SettingsSource;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const display = useHostDisplay();
  const rows = useListened(hostRows.changes, hostRows.rows);
  const hosts = display.rows(
    rows.filter((row) => row.readiness === "ready"),
    (row) => row.hostId,
    true,
  );
  if (hosts.length === 0) return null;
  const { sourceId, choose } = props.source;
  const names = hosts.map((host) => host.label);
  const none = gt("None, start with defaults");
  return (
    <ListSection footer={gt("Copied once. Accounts need a sign-in on the new host.")}>
      <Menu
        actions={[
          ...hosts.map((host) => ({
            id: host.hostId,
            title: host.label,
            subtitle:
              names.filter((name) => name === host.label).length > 1 ? host.address : undefined,
            state: host.hostId === sourceId ? ("on" as const) : ("off" as const),
          })),
          { id: NONE, title: none, state: sourceId === null ? ("on" as const) : ("off" as const) },
        ]}
        onPressAction={({ nativeEvent: { event } }) => choose(event === NONE ? null : event)}
      >
        <ListRow
          label={gt("Use settings from")}
          detail={hosts.find((host) => host.hostId === sourceId)?.label ?? none}
          disabled={props.disabled}
          onPress={() => {}}
        />
      </Menu>
    </ListSection>
  );
}

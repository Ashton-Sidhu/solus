import { useHostDisplay } from "../../lib/use-host-display";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import type { HostRow } from "@solus-mobile/features/workspace/host-rows";
import type { ListFilterMenuFolderGroup } from "./home-list-filter-menu";

export function ThreadListFilters(props: {
  readonly hosts: ReadonlyArray<Pick<HostRow, "hostId" | "label">>;
  readonly folderGroups: ReadonlyArray<ListFilterMenuFolderGroup>;
  readonly selectedHostId: string | null;
  readonly selectedFolderGroupKey: string | null;
  readonly onHostChange: (hostId: string | null) => void;
  readonly onFolderGroupChange: (key: string | null) => void;
  readonly gutter: number;
}) {
  const display = useHostDisplay();
  const gt = useGT();
  const selectedHost = props.hosts.find((host) => host.hostId === props.selectedHostId);
  const selectedGroup = props.folderGroups.find((group) => group.key === props.selectedFolderGroupKey);
  const groups = selectedGroup
    ? [selectedGroup, ...props.folderGroups.filter((group) => group !== selectedGroup)]
    : props.folderGroups;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
    >
      <ListFilterMenu
        label={selectedHost?.label ?? gt("All environments")}
        accessibilityLabel={gt("Filter threads by environment")}
        active={selectedHost !== undefined}
        actions={[
          {
            id: "all",
            title: gt("All environments"),
            state: props.selectedHostId === null ? "on" : "off",
          },
          ...display.rows(props.hosts, (host) => host.hostId).map((host) => ({
            id: JSON.stringify(host.hostId),
            title: host.label,
            state: host.hostId === props.selectedHostId ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onHostChange(null);
          else {
            const host = props.hosts.find((candidate) => JSON.stringify(candidate.hostId) === id);
            if (host) props.onHostChange(host.hostId);
          }
        }}
      />
      <ListFilterMenu
        label={selectedGroup?.label ?? gt("All projects")}
        accessibilityLabel={gt("Filter threads by project")}
        active={selectedGroup !== undefined}
        actions={[
          ...groups.map((group) => ({
            id: JSON.stringify(group.key),
            title: group.label,
            state: group.key === props.selectedFolderGroupKey ? ("on" as const) : ("off" as const),
          })),
          {
            id: "all",
            title: gt("All projects"),
            state: props.selectedFolderGroupKey === null ? "on" : "off",
          },
        ]}
        onSelect={(id) => {
          if (id === "all") props.onFolderGroupChange(null);
          else {
            const group = props.folderGroups.find((candidate) => JSON.stringify(candidate.key) === id);
            if (group) props.onFolderGroupChange(group.key);
          }
        }}
      />
      {props.selectedHostId !== null || props.selectedFolderGroupKey !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Reset thread filters")}
          className="h-8 w-8 items-center justify-center"
          onPress={() => {
            props.onHostChange(null);
            props.onFolderGroupChange(null);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

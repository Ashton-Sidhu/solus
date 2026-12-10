import type { Project } from "@solus/contracts/projects";
import { projectIconSourceOf } from "@solus/client-core/project-icon";
import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { ProjectBadge } from "../../components/ProjectFavicon";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { projectPickerDestinations } from "../../solus/project-picker";

type Destination = ReturnType<typeof projectPickerDestinations>[number];

export function NewTaskProjectRows(props: {
  readonly rows: readonly { project: Project; destinations: readonly Destination[] }[];
  readonly preferredHostId: string | null;
  readonly currentProjectId: string | null;
  readonly disabled: boolean;
  readonly onChoose: (solusProjectId: string, hostId: string, path?: string) => void;
  readonly onClear?: () => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">{gt("Projects")}</Text>
      <View
        className={Platform.OS === "android"
          ? "overflow-hidden rounded-[28px] bg-grouped-card"
          : "overflow-hidden rounded-[24px] bg-grouped-card"}
      >
        {props.rows.map(({ project, destinations }) => {
          const preferred = destinations.find((host) => host.hostId === props.preferredHostId);
          const direct = preferred?.isReady ? preferred : undefined;
          const canChooseHost = !direct && destinations.some((host) => host.isReady);
          const isSelected = project.id === props.currentProjectId;
          const row = (
            <NavigationRow
              className="bg-grouped-card"
              title={project.name}
              subtitle={direct?.path ?? (canChooseHost ? gt("Choose a folder on another host") : gt("No folder on a connected host"))}
              subtitleNumberOfLines={1}
              subtitleEllipsizeMode="middle"
              accessibilityLabel={project.name}
              accessibilityState={{ selected: isSelected, disabled: props.disabled || (!direct && !canChooseHost) }}
              disabled={props.disabled || (!direct && !canChooseHost)}
              onPress={direct ? () => props.onChoose(project.id, direct.hostId) : undefined}
              leading={<ProjectBadge source={projectIconSourceOf(project)} size={24} />}
              trailing={isSelected ? <SymbolView name="checkmark" size={16} tintColorClassName="accent-icon" /> : undefined}
            />
          );
          if (!canChooseHost || props.disabled) return <View key={project.id}>{row}</View>;
          const folders = destinations.flatMap((host) => host.roots.map((root) => ({
            id: JSON.stringify([host.hostId, root.path]),
            hostId: host.hostId,
            path: root.path,
            title: host.roots.length > 1
              ? gt("{folder} on {host}", { folder: root.name, host: host.label })
              : host.label,
            attributes: { disabled: !host.isReady },
          })));
          return (
            <Menu
              key={project.id}
              title={project.name}
              accessibilityLabel={project.name}
              actions={folders.map(({ id, title, path, attributes }) => ({
                id, title, subtitle: path, attributes,
              }))}
              onPressAction={({ nativeEvent }) => {
                const folder = folders.find(({ id }) => nativeEvent.event === id);
                if (folder && !folder.attributes.disabled) props.onChoose(project.id, folder.hostId, folder.path);
              }}
            >
              {row}
            </Menu>
          );
        })}
        {props.onClear ? (
          <NavigationRow
            className="bg-grouped-card"
            title={gt("Only this folder")}
            disabled={props.disabled}
            onPress={props.onClear}
            leading={<SymbolView name="folder" size={20} tintColorClassName="accent-icon-muted" />}
          />
        ) : null}
      </View>
    </View>
  );
}

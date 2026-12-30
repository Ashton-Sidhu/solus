import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { ProjectBadge, ProjectFavicon } from "../../components/ProjectFavicon";
import { AppText as Text } from "../../components/ui/AppText";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { ProjectPickerRow } from "./project-picker";

export function NewTaskProjectRows(props: {
  readonly rows: readonly ProjectPickerRow[];
  readonly disabled: boolean;
  /** Shows the folder under each name, for a choice between folders of one project. */
  readonly showsPath?: boolean;
  readonly onChoose: (target: NonNullable<ProjectPickerRow["target"]>) => void;
  readonly onClear?: () => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">{gt("Your projects")}</Text>
      <View
        className={Platform.OS === "android"
          ? "overflow-hidden rounded-[28px] bg-grouped-card"
          : "overflow-hidden rounded-[24px] bg-grouped-card"}
      >
        {props.rows.map(({ key, name, icon, selected, hostLabel, target }) => {
          const note = target
            ? hostLabel && gt("On {host}", { host: hostLabel })
            : hostLabel
              ? gt("{host} · offline", { host: hostLabel })
              : gt("Not set up here");
          const path = props.showsPath ? target?.path : undefined;
          return (
            <NavigationRow
              key={key}
              className="min-h-12 gap-3 bg-grouped-card"
              title={name}
              subtitle={path}
              subtitleEllipsizeMode="middle"
              subtitleNumberOfLines={1}
              accessibilityLabel={path ? `${name}, ${path}` : note ? `${name}, ${note}` : name}
              accessibilityState={{ selected, disabled: props.disabled || !target }}
              disabled={props.disabled || !target}
              onPress={target ? () => props.onChoose(target) : undefined}
              leading={icon ? <ProjectBadge source={icon} size={20} /> : target ? (
                <ProjectFavicon
                  environmentId={target.hostId}
                  size={20}
                  projectTitle={name}
                  workspaceRoot={target.path}
                />
              ) : null}
              trailing={
                <>
                  {note ? <Text className="max-w-[45%] text-sm text-foreground-muted" numberOfLines={1}>{note}</Text> : null}
                  {selected ? <SymbolView name="checkmark" size={16} tintColorClassName="accent-icon" /> : null}
                </>
              }
            />
          );
        })}
        {props.onClear ? (
          <NavigationRow
            className="min-h-12 gap-3 bg-grouped-card"
            title={gt("No project")}
            disabled={props.disabled}
            onPress={props.onClear}
            leading={<SymbolView name="folder" size={20} tintColorClassName="accent-icon-muted" />}
            trailing={null}
          />
        ) : null}
      </View>
    </View>
  );
}

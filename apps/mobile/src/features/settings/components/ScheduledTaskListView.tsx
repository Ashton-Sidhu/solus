import { useRef, type ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View, type TextInputInstance } from "react-native";
import {
  automationSorts,
  automationTriggers,
  automationViews,
  type AutomationSort,
  type AutomationView,
} from "@solus/client-core/automation-list";
import type { AutomationTriggerType } from "@solus/contracts/types";
import { SettingsScreen } from "./SettingsScreen";
import { AppText } from "../../../components/ui/AppText";
import { SearchField } from "../../../components/ui/SearchField";
import { ListFilterMenu } from "../../layout/workspace/ListFilterMenu";
import { useSettingsEnvironmentMenu } from "./SettingsEnvironmentFilterHeader";
import { useSolusSettingsFilter } from "../settings-environment-filter";

export function ScheduledTaskListView(props: {
  disabled: boolean;
  onNew: () => void;
  selecting: boolean;
  onSelect: () => void;
  query: string;
  onQuery: (value: string) => void;
  sort: AutomationSort;
  onSort: (value: AutomationSort) => void;
  trigger?: AutomationTriggerType;
  onTrigger: (value?: AutomationTriggerType) => void;
  view: AutomationView;
  onView: (value: AutomationView) => void;
  counts: Record<AutomationView, number>;
  children: ReactNode;
}) {
  const gt = useGT();
  const input = useRef<TextInputInstance>(null);
  const menu = useSettingsEnvironmentMenu();
  const { selectableFolders, selectedFolderKey, selectedFolders, selectFolder } =
    useSolusSettingsFilter();
  return (
    <SettingsScreen
      title={gt("Automations")}
      actions={
        props.selecting
          ? []
          : [
              {
                accessibilityLabel: gt("New automation"),
                icon: "plus",
                disabled: props.disabled,
                onPress: props.onNew,
              },
            ]
      }
      trailing={
        <Pressable accessibilityRole="button" hitSlop={8} onPress={props.onSelect}>
          <AppText className="text-foreground">
            {props.selecting ? gt("Cancel") : gt("Select")}
          </AppText>
        </Pressable>
      }
      menus={[menu]}
    >
      <View className="gap-2 pt-2">
        <View className="flex-row px-4">
          <SearchField
            inputRef={input}
            value={props.query}
            onChangeText={props.onQuery}
            autoFocus={false}
            accessibilityLabel={gt("Search automations")}
            placeholder={gt("Search automations")}
            clearAccessibilityLabel={gt("Clear search")}
          />
        </View>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="items-center gap-2 px-4 py-1"
        >
          <ListFilterMenu
            label={
              automationTriggers.find((t) => t.value === props.trigger)?.label ?? gt("Filters")
            }
            accessibilityLabel={gt("Filter by schedule")}
            icon
            active={!!props.trigger}
            actions={[
              { id: "all", title: gt("All schedules"), state: !props.trigger ? "on" : "off" },
              ...automationTriggers.map((t) => ({
                id: t.value,
                title: t.label,
                state: t.value === props.trigger ? ("on" as const) : ("off" as const),
              })),
            ]}
            onSelect={(id) =>
              props.onTrigger(automationTriggers.find((t) => t.value === id)?.value)
            }
          />
          <ListFilterMenu
            label={selectedFolders[0]?.folderName ?? gt("All projects")}
            accessibilityLabel={gt("Filter by project")}
            actions={[
              { id: "all", title: gt("All projects"), state: !selectedFolderKey ? "on" : "off" },
              ...selectableFolders.map((f) => ({
                id: f.key,
                title: f.folderName,
                state: f.key === selectedFolderKey ? ("on" as const) : ("off" as const),
              })),
            ]}
            onSelect={(id) => selectFolder(id === "all" ? null : id)}
          />
          <ListFilterMenu
            label={automationSorts.find((s) => s.value === props.sort)?.label ?? gt("Sort")}
            accessibilityLabel={gt("Sort automations")}
            actions={automationSorts.map((s) => ({
              id: s.value,
              title: s.label,
              state: s.value === props.sort ? "on" : "off",
            }))}
            onSelect={(id) =>
              props.onSort(automationSorts.find((s) => s.value === id)?.value ?? "last")
            }
          />
        </ScrollView>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="items-center gap-1 px-3 pb-1"
        >
          {automationViews.map((item) => (
            <Pressable
              key={item.value}
              accessibilityRole="button"
              accessibilityState={{ selected: props.view === item.value }}
              className={`flex-row items-center gap-2 rounded-xl px-3 py-2 ${props.view === item.value ? "bg-subtle" : ""}`}
              onPress={() => props.onView(item.value)}
            >
              <AppText className="text-foreground">{item.label}</AppText>
              <AppText className="text-sm text-foreground-muted">
                {props.counts[item.value]}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {props.children}
    </SettingsScreen>
  );
}

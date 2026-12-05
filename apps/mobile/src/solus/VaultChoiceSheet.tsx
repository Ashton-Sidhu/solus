import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui/AppText";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { Sheet } from "../components/ui/Sheet";
import { SettingsSection } from "../features/settings/components/SettingsSection";

export interface VaultChoice {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
}

/** One pick from a list in T3's sheet: a vault item, a field of it, or a 1Password item. */
export function VaultChoiceSheet(props: {
  readonly title: string;
  readonly note?: string;
  readonly choices: readonly VaultChoice[];
  readonly selected: string | null;
  readonly onPick: (key: string) => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        {props.note ? <AppText className="text-sm text-foreground-muted">{props.note}</AppText> : null}
        <SettingsSection>
          {props.choices.map((choice, index) => (
            <ListChoiceRow
              key={choice.key}
              label={choice.label}
              description={choice.description}
              selected={choice.key === props.selected}
              separated={index > 0}
              onPress={() => {
                props.onPick(choice.key);
                props.onClose();
              }}
            />
          ))}
        </SettingsSection>
      </ScrollView>
    </Sheet>
  );
}

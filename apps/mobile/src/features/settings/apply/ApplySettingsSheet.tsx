import type {
  ApplyRow,
  ApplySettingRow,
  ApplyWindowView,
} from "@solus/client-core/apply-settings-session";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View, type TextInputInstance } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { SearchField } from "../../../components/ui/SearchField";
import { Sheet } from "../../../components/ui/Sheet";
import { cn } from "../../../lib/cn";
import { solus } from "../../../runtime";

const SHORT_LIST = 5;
const SEARCHED_HOSTS = 6;

export function ApplySettingsSheet(props: { readonly view: ApplyWindowView }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { view } = props;
  const isApplying = view.phase === "applying";
  return (
    <Sheet
      title={gt("Apply to other hosts")}
      onClose={() => solus.applySettings.closeWindow()}
      dismissDisabled={isApplying}
    >
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        <ScrollView
          nestedScrollEnabled
          className="flex-1 bg-sheet-solid"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-5 p-5"
        >
          <AppText className="px-2 text-sm text-foreground-muted">
            {gt("From {host}", { host: view.fromName })}
          </AppText>
          {view.phase === "failed" ? (
            <View className="gap-3">
              <AppText accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
                {gt("Could not read the settings of {host}.", { host: view.fromName })} {view.error}
              </AppText>
              <Button label={gt("Try again")} onPress={() => solus.applySettings.retry()} />
            </View>
          ) : (
            <>
              <SettingList settings={view.settings} disabled={isApplying} />
              <HostList view={view} disabled={isApplying} />
            </>
          )}
        </ScrollView>
        <View
          className="gap-2 border-t border-border-subtle bg-sheet-solid px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          {view.leftOutText ? (
            <AppText accessibilityLiveRegion="polite" className="px-2 text-sm text-foreground-muted">
              {view.leftOutText}
            </AppText>
          ) : null}
          <Button
            label={
              isApplying
                ? gt("Applying…")
                : view.tickedCount === 0
                  ? gt("Choose hosts")
                  : view.tickedCount === 1
                    ? gt("Apply to 1 host")
                    : gt("Apply to {count} hosts", { count: view.tickedCount })
            }
            tone="primary"
            fullWidth
            loading={isApplying}
            disabled={!view.canApply}
            onPress={() => void solus.applySettings.apply()}
          />
        </View>
      </KeyboardAvoidingView>
    </Sheet>
  );
}

function SettingList(props: {
  readonly settings: readonly ApplySettingRow[];
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const [showsAll, setShowsAll] = useState(false);
  const { settings } = props;
  const shown =
    showsAll || settings.length <= SHORT_LIST + 1
      ? settings
      : settings.filter((setting, index) => index < SHORT_LIST || setting.isTicked);
  return (
    <ListSection title={gt("Settings")}>
      {settings.length === 0 ? (
        <AppText className="px-4 py-3 text-foreground-muted">
          <T>Reading settings…</T>
        </AppText>
      ) : null}
      {shown.map((setting, index) => (
        <CheckRow
          key={setting.id}
          label={setting.label}
          detail={setting.text}
          checked={setting.isTicked}
          separated={index > 0}
          disabled={props.disabled}
          onPress={() => solus.applySettings.toggleSetting(setting.id)}
        />
      ))}
      {shown.length < settings.length ? (
        <View className="border-t border-border-subtle">
          <Button
            label={gt("Show {count} more", { count: settings.length - shown.length })}
            tone="text"
            onPress={() => setShowsAll(true)}
          />
        </View>
      ) : null}
    </ListSection>
  );
}

function HostList(props: { readonly view: ApplyWindowView; readonly disabled: boolean }) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance | null>(null);
  const { view, disabled } = props;
  const isSearched = view.query.trim() !== "";
  const hasAll = view.targetCount > 1 && view.rows.length > 0;
  return (
    <View className="gap-2">
      <AppText textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
        <T>Hosts</T>
      </AppText>
      {view.targetCount >= SEARCHED_HOSTS || isSearched ? (
        <View className="flex-row">
          <SearchField
            autoFocus={false}
            inputRef={inputRef}
            accessibilityLabel={gt("Search hosts")}
            clearAccessibilityLabel={gt("Clear search")}
            placeholder={gt("Search hosts")}
            value={view.query}
            onChangeText={(query) => solus.applySettings.search(query)}
          />
        </View>
      ) : null}
      <ListSection>
        {hasAll ? (
          <CheckRow
            label={
              isSearched
                ? view.rows.length === 1
                  ? gt("1 match")
                  : gt("All {count} matches", { count: view.rows.length })
                : gt("All {count} hosts", { count: view.targetCount })
            }
            checked={view.allState === "all" ? true : view.allState === "some" ? "mixed" : false}
            disabled={disabled || !view.canTickAll}
            onPress={() => solus.applySettings.toggleAll()}
          />
        ) : null}
        {view.rows.map((row, index) => (
          <HostCheckRow
            key={row.key}
            row={row}
            separated={hasAll || index > 0}
            disabled={disabled}
          />
        ))}
        {view.rows.length === 0 ? (
          <AppText className="px-4 py-3 text-foreground-muted">
            <T>No host matches</T>
          </AppText>
        ) : null}
      </ListSection>
    </View>
  );
}

function HostCheckRow(props: {
  readonly row: ApplyRow;
  readonly separated: boolean;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { row } = props;
  return (
    <CheckRow
      label={row.target.name}
      description={[row.target.detail, row.note].filter(Boolean).join("\n") || undefined}
      detail={row.state === "loading" ? gt("Reading…") : row.now}
      checked={row.isTicked}
      separated={props.separated}
      disabled={props.disabled || row.state === "loading" || row.state === "blocked"}
      onPress={() => solus.applySettings.toggleHost(row.key)}
    />
  );
}

function CheckRow(props: {
  readonly label: string;
  readonly description?: string;
  readonly detail?: string;
  readonly checked: boolean | "mixed";
  readonly separated?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const isFilled = props.checked !== false;
  return (
    <RowPressable
      accessibilityRole="checkbox"
      accessibilityLabel={[props.label, props.detail, props.description].filter(Boolean).join(", ")}
      accessibilityState={{ checked: props.checked, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn("bg-grouped-card", props.separated && "border-t border-border-subtle")}
    >
      <ListRowLayout
        label={props.label}
        description={props.description}
        detail={props.detail}
        disabled={props.disabled}
        leading={
          <View
            className={cn(
              "size-5 items-center justify-center rounded-full",
              isFilled ? "bg-primary" : "border border-input-border",
            )}
          >
            {isFilled ? (
              <SymbolView
                name={props.checked === "mixed" ? "minus" : "checkmark"}
                size={13}
                tintColorClassName="accent-primary-foreground"
              />
            ) : null}
          </View>
        }
      />
    </RowPressable>
  );
}

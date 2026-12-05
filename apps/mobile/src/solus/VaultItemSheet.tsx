import type { HostApi } from "@solus/client-core/host-api";
import type { VaultItem } from "@solus/contracts/vault-items";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SecretTextInput } from "../components/ui/SecretTextInput";
import { Sheet } from "../components/ui/Sheet";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import {
  fieldDraft,
  itemDraft,
  itemSaveRequest,
  REVEAL_MS,
  usedByLine,
  type VaultItemDraft,
} from "./vault-settings";

/**
 * Add or edit one vault item. Values go in secure fields; on an edit, empty
 * values keep the fields. A revealed value lives only in this sheet's state and
 * hides after 30 seconds.
 */
export function VaultItemSheet(props: {
  readonly api: HostApi;
  /** Null adds an item. */
  readonly item: VaultItem | null;
  readonly items: readonly VaultItem[];
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const { api, item } = props;
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<VaultItemDraft>(() => itemDraft(item));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const result = itemSaveRequest(draft, item, props.items);
  const isLinked = item?.kind === "linked";

  const change = (patch: Partial<VaultItemDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const changeField = (key: string, patch: { name?: string; value?: string }) =>
    change({ fields: draft.fields.map((field) => (field.key === key ? { ...field, ...patch } : field)) });

  const save = async () => {
    if (!("request" in result) || busy) return;
    setBusy(true);
    try {
      await api.vaultItemSave(result.request);
      props.refresh();
      props.onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!item) return;
    Dialog.confirm({
      title: `Delete ${item.name}?`,
      message: isLinked
        ? "The item stays in 1Password. Agents and apps on this host can no longer use it."
        : "Its values are removed from this host. Agents and apps can no longer use it.",
      confirmText: "Delete",
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        api
          .vaultItemDelete(item.id)
          .then(() => {
            props.refresh();
            props.onClose();
          })
          // The host refuses while an app binds the item, and names the apps.
          .catch((cause: unknown) => Dialog.alert(`Could not delete ${item.name}`, errorMessage(cause)))
          .finally(() => setBusy(false));
      },
    });
  };

  const usedBy = item ? usedByLine(item) : null;
  return (
    <Sheet title={item ? item.name : "Add item"} onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2">
          <AppText className="text-sm text-foreground-muted">Name</AppText>
          <AppTextInput
            accessibilityLabel="Item name"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            className="min-h-10 rounded-xl px-3 py-2"
            placeholder="Stripe"
            value={draft.name}
            onChangeText={(name) => change({ name })}
          />
        </View>
        {isLinked ? (
          <AppText selectable className="font-mono text-xs text-foreground-muted">
            {item?.reference ?? "1Password item"}
          </AppText>
        ) : (
          <View className="gap-3">
            {item ? (
              <AppText className="text-sm text-foreground-muted">
                Leave the values empty to keep them. To change one value, type each value again.
              </AppText>
            ) : null}
            {draft.fields.map((field) => (
              <View key={field.key} className="gap-2 rounded-2xl border border-border p-3">
                <View className="flex-row items-center gap-2">
                  <AppTextInput
                    accessibilityLabel="Field name"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    className="min-h-10 flex-1 rounded-xl px-3 py-2"
                    placeholder="password"
                    value={field.name}
                    onChangeText={(name) => changeField(field.key, { name })}
                  />
                  {draft.fields.length > 1 ? (
                    <Button
                      label="Remove"
                      accessibilityLabel={`Remove the field ${field.name}`}
                      tone="text"
                      size="compact"
                      disabled={busy}
                      onPress={() => change({ fields: draft.fields.filter((other) => other.key !== field.key) })}
                    />
                  ) : null}
                </View>
                <SecretTextInput
                  accessibilityLabel={`Value of ${field.name || "the field"}`}
                  placeholder={item ? "Unchanged" : "Value"}
                  editable={!busy}
                  value={field.value}
                  onChangeText={(value) => changeField(field.key, { value })}
                  onSubmitEditing={() => undefined}
                />
              </View>
            ))}
            <Button
              label="Add field"
              tone="secondary"
              disabled={busy}
              onPress={() => change({ fields: [...draft.fields, fieldDraft()] })}
            />
          </View>
        )}
        <SettingsSection>
          <SettingsSwitchRow
            label="Always allow agents"
            subtitle="Agents of this machine's owner get this item with no card."
            value={draft.alwaysAllowAgents}
            disabled={busy}
            onValueChange={(alwaysAllowAgents) => change({ alwaysAllowAgents })}
          />
        </SettingsSection>
        {"problem" in result && draft.name ? (
          <AppText className="text-sm text-foreground-muted">{result.problem}</AppText>
        ) : null}
        {error ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        <Button
          label={busy ? "Saving…" : "Save"}
          tone="primary"
          fullWidth
          disabled={busy || !("request" in result)}
          onPress={() => void save()}
        />
        {item ? <RevealSection api={api} item={item} /> : null}
        {usedBy ? <AppText className="text-sm text-foreground-muted">{usedBy}</AppText> : null}
        {item ? <Button label="Delete item" tone="danger" fullWidth disabled={busy} onPress={remove} /> : null}
      </ScrollView>
    </Sheet>
  );
}

/** One field's value on request. It is never kept outside this state, and hides after `REVEAL_MS`. */
function RevealSection(props: { readonly api: HostApi; readonly item: VaultItem }) {
  const [revealed, setRevealed] = useState<{ field: string; value: string } | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a revealed value hides after a fixed time
  useEffect(() => {
    if (!revealed) return;
    const timer = setTimeout(() => setRevealed(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealed]);

  const reveal = (field: string) => {
    setReading(field);
    props.api
      .vaultItemReveal({ id: props.item.id, field })
      .then((value) => setRevealed({ field, value }))
      .catch((cause: unknown) => Dialog.alert(`Could not reveal ${field}`, errorMessage(cause)))
      .finally(() => setReading(null));
  };

  return (
    <SettingsSection title="Reveal a value">
      {props.item.fieldNames.map((field) =>
        revealed?.field === field ? (
          <View key={field} className="gap-2 px-4 py-3">
            <AppText className="text-sm text-foreground-muted">{field}</AppText>
            <AppText selectable className="font-mono text-sm text-foreground">
              {revealed.value}
            </AppText>
            <View className="flex-row gap-2">
              <Button
                label="Copy"
                tone="secondary"
                size="compact"
                onPress={() => void Clipboard.setStringAsync(revealed.value).catch(() => undefined)}
              />
              <Button label="Hide" tone="text" size="compact" onPress={() => setRevealed(null)} />
            </View>
          </View>
        ) : (
          <SettingsRow
            key={field}
            icon="eye"
            label={`Reveal ${field}`}
            disabled={reading !== null}
            onPress={() => reveal(field)}
          />
        ),
      )}
    </SettingsSection>
  );
}

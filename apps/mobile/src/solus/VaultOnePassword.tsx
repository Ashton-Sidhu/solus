import type { HostApi } from "@solus/client-core/host-api";
import {
  isOnePasswordServiceAccountToken,
  ONE_PASSWORD_SERVICE_ACCOUNT_URL,
  sameVaultItemName,
  type OnePasswordItemSummary,
  type VaultItem,
} from "@solus/contracts/vault-items";
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SecretTextInput } from "../components/ui/SecretTextInput";
import { Sheet } from "../components/ui/Sheet";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { onePasswordItemLine } from "./vault-settings";

/**
 * 1Password on the phone: a service account token only. The desktop app
 * sign-in shows its prompt on the host, which a person on a phone cannot reach,
 * so the host refuses it from a remote device.
 */
export function OnePasswordTokenSheet(props: {
  readonly api: HostApi;
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async (value: string) => {
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.api.vaultOnePasswordConnect({ mode: "service-account", token: value.trim() });
      setToken("");
      props.refresh();
      props.onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const change = (text: string) => {
    setToken(text);
    if (!token && isOnePasswordServiceAccountToken(text)) void connect(text);
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (!isOnePasswordServiceAccountToken(text)) {
      setError("The clipboard has no service account token. Copy the token in 1Password, then try again.");
      return;
    }
    setToken(text.trim());
    void connect(text);
  };
  return (
    <Sheet title="Connect 1Password" onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <AppText className="text-sm text-foreground-muted">
          Paste a service account token. Solus connects at once. The values stay in 1Password.
        </AppText>
        <Button
          label={busy ? "Connecting…" : "Paste token"}
          tone="primary"
          fullWidth
          disabled={busy}
          onPress={() => void paste()}
        />
        <SecretTextInput
          accessibilityLabel="Service account token"
          placeholder="Or type the token (ops_…)"
          editable={!busy}
          value={token}
          onChangeText={change}
          onSubmitEditing={() => void connect(token)}
        />
        {error ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        {token.trim() && !busy ? (
          <Button label="Connect" fullWidth onPress={() => void connect(token)} />
        ) : null}
        <Button
          label="Make a service account in 1Password"
          tone="text"
          fullWidth
          onPress={() => void Linking.openURL(ONE_PASSWORD_SERVICE_ACCOUNT_URL)}
        />
        <AppText className="text-xs text-foreground-muted">
          To connect with the 1Password app, open the Vault in Solus on the host.
        </AppText>
      </ScrollView>
    </Sheet>
  );
}

type ItemList =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: string }
  | { readonly status: "ready"; readonly items: readonly OnePasswordItemSummary[] };

/** The 1Password items, read once when the sheet opens. A pick makes a linked item; no value is copied. */
export function OnePasswordLinkSheet(props: {
  readonly api: HostApi;
  readonly items: readonly VaultItem[];
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<ItemList>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one read of the picker list for this open sheet
  useEffect(() => {
    let isCurrent = true;
    setList({ status: "loading" });
    props.api
      .vaultOnePasswordItems()
      .then((items) => isCurrent && setList({ status: "ready", items }))
      .catch((cause: unknown) => isCurrent && setList({ status: "error", error: errorMessage(cause) }));
    return () => {
      isCurrent = false;
    };
  }, [props.api, attempt]);

  const link = (summary: OnePasswordItemSummary, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (props.items.some((item) => sameVaultItemName(item.name, trimmed))) {
      Dialog.alert("The vault has an item with this name", "Use another name.");
      return;
    }
    setBusy(true);
    props.api
      .vaultItemSave({ name: trimmed, link: { vaultId: summary.vaultId, itemId: summary.itemId } })
      .then(() => {
        props.refresh();
        props.onClose();
      })
      .catch((cause: unknown) => Dialog.alert(`Could not link ${summary.title}`, errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  const askName = (summary: OnePasswordItemSummary) =>
    Dialog.prompt({
      title: "Name in the vault",
      message: "Agents name the item by this name.",
      initialValue: summary.title,
      confirmText: "Link",
      onConfirm: (name) => link(summary, name),
    });

  return (
    <Sheet title="Link a 1Password item" onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        {list.status === "loading" ? (
          <AppText className="text-sm text-foreground-muted">Reading 1Password…</AppText>
        ) : list.status === "error" ? (
          <>
            <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
              {list.error}
            </AppText>
            <Button label="Try again" tone="primary" onPress={() => setAttempt((count) => count + 1)} />
          </>
        ) : list.items.length === 0 ? (
          <AppText className="text-sm text-foreground-muted">
            The service account can read no items. Give it access to a 1Password vault.
          </AppText>
        ) : (
          <SettingsSection>
            {list.items.map((summary) => (
              <SettingsRow
                key={`${summary.vaultId}/${summary.itemId}`}
                icon="link"
                label={summary.title}
                value={onePasswordItemLine(summary)}
                valuePosition="below"
                disabled={busy || summary.linkedItemId !== null}
                onPress={() => askName(summary)}
              />
            ))}
          </SettingsSection>
        )}
      </ScrollView>
    </Sheet>
  );
}

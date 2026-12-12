import { useEffect, useRef, useState } from "react";
import { Alert, Modal, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { BrowserPage } from "@solus/contracts/browser-types";
import { loginOrigin, type BrowserAccounts, type PasswordAction } from "@solus/contracts/browser-passwords";
import { useVault } from "../settings/vault/vault";
import { solus } from "../../runtime";
import { AppText } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function BrowserPasswords({ hostId, page }: { hostId: string; page: BrowserPage }) {
  const { themeVariables } = useAppearancePreferences();
  const [open, setOpen] = useState(false);
  const vault = useVault(hostId, open);
  const choices = vault.data?.items.filter((item) =>
    item.fieldNames.some((field) => field.toLowerCase() === "password"),
  );
  const [saved, setSaved] = useState<BrowserAccounts>();
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const origin = loginOrigin(page.url);
  const id = page.browserPageId;

  async function run(action: PasswordAction) {
    if (!origin) return;
    const current = ++sequence.current;
    setBusy(true);
    setPassword("");
    try {
      const result = await solus.browser.passwords(hostId, { browserPageId: id, origin, action });
      if (current === sequence.current) setSaved(result);
    } catch (error) {
      if (current === sequence.current)
        Alert.alert("Passwords", error instanceof Error ? error.message : "Could not open passwords.");
    } finally {
      if (current === sequence.current) setBusy(false);
    }
  }

  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  function dismiss() {
    sequence.current++;
    setPassword("");
    setAccount("");
    setOpen(false);
    setSaved(undefined);
    setBusy(false);
  }

  return (
    <>
      <ControlPill
        icon={{ ios: "key.fill", android: "lock" }}
        accessibilityLabel="Passwords and sign-in"
        onPress={() => {
          setOpen(true);
          void run({ kind: "list" });
        }}
      />
      <Modal visible={open} presentationStyle="pageSheet" animationType="slide" onRequestClose={dismiss}>
        <SafeAreaView
          style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"], paddingHorizontal: 16 }}
        >
          <ScrollView keyboardShouldPersistTaps="handled">
            <AppText className="text-lg font-semibold">{origin ?? "HTTPS required"}</AppText>
            <AppText>Browser tools are paused for this profile. Close sign-in tabs to resume.</AppText>
            <ControlPill variant="pill" label="Back to site" onPress={dismiss} />
            {saved?.accounts.map((name) => (
              <View key={name} className="flex-row items-center justify-between">
                <AppText className="flex-1" numberOfLines={1}>
                  {name}
                </AppText>
                <ControlPill
                  variant="pill"
                  label="Fill"
                  disabled={busy}
                  onPress={() => void run({ kind: "fill", account: name })}
                />
                <ControlPill
                  variant="pill"
                  label="Remove"
                  disabled={busy}
                  onPress={() => void run({ kind: "remove", account: name })}
                />
              </View>
            ))}
            {saved && !saved.never && (
              <>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="bg-subtle text-foreground my-2 rounded-xl p-3"
                  placeholder="Username or email"
                  value={account}
                  onChangeText={setAccount}
                />
                {choices?.map((item) => (
                  <ControlPill
                    key={item.id}
                    variant="pill"
                    label={"Link Vault · " + item.name}
                    disabled={busy || !account.trim()}
                    onPress={() =>
                      Alert.alert(
                        "Link " + item.name + " to " + origin + "?",
                        "This replaces any saved login for " + account.trim() + ".",
                        [
                          { text: "Cancel" },
                          { text: "Link", onPress: () => void run({ kind: "link", account, itemId: item.id }) },
                        ],
                      )
                    }
                  />
                ))}
                <TextInput
                  secureTextEntry
                  className="bg-subtle text-foreground my-2 rounded-xl p-3"
                  placeholder="Password"
                  value={password}
                  onChangeText={setPassword}
                />
                <ControlPill
                  variant="primary"
                  label={saved.accounts.includes(account.trim()) ? "Update login" : "Save login"}
                  disabled={busy || !account.trim() || !password}
                  onPress={() => void run({ kind: "save", account, password })}
                />
                <ControlPill
                  variant="pill"
                  label="Generate and fill"
                  disabled={busy || !account.trim()}
                  onPress={() => void run({ kind: "generate", account })}
                />
              </>
            )}
            {saved && (
              <ControlPill
                variant="pill"
                label={saved.never ? "Allow saving" : "Never save on this site"}
                disabled={busy}
                onPress={() => void run({ kind: "never", enabled: !saved.never })}
              />
            )}
            <AppText>{saved?.message}</AppText>
            <ControlPill
              variant="pill"
              label="Close sign-in tab"
              onPress={() => {
                dismiss();
                void solus.browser
                  .close(hostId, id)
                  .catch((error: Error) => Alert.alert("Close sign-in tab", error.message));
              }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

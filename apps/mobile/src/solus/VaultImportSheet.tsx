import type { HostApi } from "@solus/client-core/host-api";
import { importBatches, parseVaultFile, type ParsedVaultFile } from "@solus/client-core/vault-import";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { File } from "expo-file-system";
import { useState } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { importResultLine, IMPORT_FILE_MAX_BYTES, initialImportSelection } from "./vault-settings";

/**
 * Import of a 1Password `.1pux` file or a CSV file (docs/plans/password-vault.md
 * §5.3). The phone reads and parses the file; only the chosen items go to the
 * host, in batches. The file never goes to the host.
 */
export function VaultImportSheet(props: {
  readonly api: HostApi;
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [file, setFile] = useState<ParsedVaultFile | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    setDone(null);
    const { getDocumentAsync } = await import("expo-document-picker");
    const endHandoff = beginForegroundHandoff();
    let picked: Awaited<ReturnType<typeof getDocumentAsync>>;
    try {
      // A readable cache copy: FileSystem may not read provider URIs directly.
      picked = await getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    } finally {
      endHandoff();
    }
    const asset = picked.canceled ? undefined : picked.assets[0];
    if (!asset) return;
    setBusy(true);
    try {
      const source = new File(asset.uri);
      if ((source.size ?? 0) > IMPORT_FILE_MAX_BYTES) throw new Error("The file is too large to import.");
      const parsed = parseVaultFile(new Uint8Array(await source.arrayBuffer()));
      setFile(parsed);
      setChosen(initialImportSelection(parsed.items));
    } catch (cause) {
      setFile(null);
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    let imported = 0;
    let renamed = 0;
    try {
      for (const batch of importBatches(file.items.filter((_, index) => chosen.has(index)))) {
        const result = await props.api.vaultImport({ source: file.source, items: batch });
        imported += result.imported;
        renamed += result.renamed;
      }
      setFile(null);
      setChosen(new Set());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      if (imported > 0) setDone(importResultLine(imported, renamed));
      props.refresh();
      setBusy(false);
    }
  };

  const toggle = (index: number, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(index);
      else next.delete(index);
      return next;
    });

  return (
    <Sheet title="Import" onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <AppText className="text-sm text-foreground-muted">
          Choose a 1Password export (.1pux) or a CSV file from a password manager. The phone reads
          the file; only the items you choose go to the host. One-time password codes are not imported.
        </AppText>
        <Button
          label={file ? "Choose another file" : "Choose a file"}
          tone="secondary"
          fullWidth
          disabled={busy}
          onPress={() => void pick()}
        />
        {done ? <AppText className="text-sm text-foreground">{done}</AppText> : null}
        {error ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        {file ? (
          <>
            <AppText className="text-sm text-foreground-muted">
              {file.items.length} items{file.skipped ? ` · ${file.skipped} with no value to keep` : ""}
            </AppText>
            <SettingsSection>
              {file.items.map((item, index) => (
                <SettingsSwitchRow
                  key={index}
                  label={item.name}
                  subtitle={[item.group, item.archived ? "Archived" : null, item.fields.map((field) => field.name).join(", ")]
                    .filter(Boolean)
                    .join(" · ")}
                  value={chosen.has(index)}
                  disabled={busy}
                  onValueChange={(on) => toggle(index, on)}
                />
              ))}
            </SettingsSection>
            <Button
              label={busy ? "Importing…" : `Import ${chosen.size} items`}
              tone="primary"
              fullWidth
              disabled={busy || chosen.size === 0}
              onPress={() => void runImport()}
            />
          </>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

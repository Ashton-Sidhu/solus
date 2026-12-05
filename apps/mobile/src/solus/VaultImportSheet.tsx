import type { HostApi } from "@solus/client-core/host-api";
import {
  csvImportRows,
  importBatches,
  importResultText,
  initialImportSelection,
  onePasswordImportRows,
  parseCsvFile,
  type ImportRow,
  type ParsedVaultFile,
} from "@solus/client-core/vault-import";
import {
  VAULT_IMPORT_BATCH_MAX,
  VAULT_ONE_PASSWORD_IMPORT_BATCH_MAX,
  type OnePasswordItemSummary,
  type VaultImportResult,
} from "@solus/contracts/vault-items";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { File } from "expo-file-system";
import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../features/settings/components/SettingsSwitchRow";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { IMPORT_FILE_MAX_BYTES } from "./vault-settings";

type Loaded =
  | { readonly source: "csv"; readonly file: ParsedVaultFile; readonly rows: readonly ImportRow[] }
  | { readonly source: "1password"; readonly items: readonly OnePasswordItemSummary[]; readonly rows: readonly ImportRow[] };

async function sendImport(api: HostApi, target: Loaded, chosen: ReadonlySet<number>, total: VaultImportResult) {
  const add = (result: VaultImportResult) => {
    total.imported += result.imported;
    total.renamed += result.renamed;
    total.skipped += result.skipped;
  };
  if (target.source === "csv") {
    const items = target.file.items.filter((_, index) => chosen.has(index)).map(({ name, fields }) => ({ name, fields }));
    for (const batch of importBatches(items, VAULT_IMPORT_BATCH_MAX))
      add(await api.vaultImport({ source: "csv-import", items: batch }));
    return;
  }
  const refs = target.items
    .filter((_, index) => chosen.has(index))
    .map((item) => ({ vaultId: item.vaultId, itemId: item.itemId }));
  for (const batch of importBatches(refs, VAULT_ONE_PASSWORD_IMPORT_BATCH_MAX))
    add(await api.vaultImport({ source: "1password-import", items: batch }));
}

export function VaultImportSheet(props: {
  readonly api: HostApi;
  readonly source: "csv" | "1password";
  readonly refresh: () => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const show = (next: Loaded) => {
    setLoaded(next);
    setChosen(initialImportSelection(next.rows));
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one read of the 1Password items for this open sheet
  useEffect(() => {
    if (props.source !== "1password") return;
    let isCurrent = true;
    setBusy(true);
    setError(null);
    props.api
      .vaultOnePasswordItems()
      .then((items) => isCurrent && show({ source: "1password", items, rows: onePasswordImportRows(items) }))
      .catch((cause: unknown) => isCurrent && setError(errorMessage(cause)))
      .finally(() => isCurrent && setBusy(false));
    return () => {
      isCurrent = false;
    };
  }, [props.api, props.source, attempt]);

  const pick = async () => {
    setError(null);
    setDone(null);
    const { getDocumentAsync } = await import("expo-document-picker");
    const endHandoff = beginForegroundHandoff();
    let picked: Awaited<ReturnType<typeof getDocumentAsync>>;
    try {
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
      const file = parseCsvFile(await source.text());
      show({ source: "csv", file, rows: csvImportRows(file.items) });
    } catch (cause) {
      setLoaded(null);
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!loaded || busy) return;
    setBusy(true);
    setError(null);
    const total: VaultImportResult = { imported: 0, renamed: 0, skipped: 0 };
    try {
      await sendImport(props.api, loaded, chosen, total);
      setChosen(new Set());
      if (loaded.source === "csv") setLoaded(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      if (total.imported > 0 || total.skipped > 0) setDone(importResultText(total));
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

  const isOnePassword = props.source === "1password";
  return (
    <Sheet title={isOnePassword ? "Import from 1Password" : "Import a CSV file"} onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <AppText className="text-sm text-foreground-muted">
          {isOnePassword
            ? "The host reads the items you choose from 1Password and keeps a copy of their values. Later changes in 1Password do not change the copy: link an item to keep it current. One-time password codes are not imported."
            : "Choose a CSV export from a password manager. The phone reads the file; only the items you choose go to the host."}
        </AppText>
        {isOnePassword ? null : (
          <Button
            label={loaded ? "Choose another file" : "Choose a file"}
            tone="secondary"
            fullWidth
            disabled={busy}
            onPress={() => void pick()}
          />
        )}
        {isOnePassword && !loaded && busy ? (
          <AppText className="text-sm text-foreground-muted">Reading 1Password…</AppText>
        ) : null}
        {done ? <AppText className="text-sm text-foreground">{done}</AppText> : null}
        {error ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        {isOnePassword && !loaded && !busy && error ? (
          <Button label="Try again" tone="primary" onPress={() => setAttempt((count) => count + 1)} />
        ) : null}
        {loaded && loaded.rows.length === 0 ? (
          <AppText className="text-sm text-foreground-muted">
            {isOnePassword
              ? "1Password gives no items. Give the service account access to a 1Password vault."
              : "This file has no items with a value to keep."}
          </AppText>
        ) : null}
        {loaded && loaded.rows.length > 0 ? (
          <ImportChoices
            rows={loaded.rows}
            skipped={loaded.source === "csv" ? loaded.file.skipped : 0}
            chosen={chosen}
            busy={busy}
            onToggle={toggle}
            onImport={() => void runImport()}
          />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

function ImportChoices(props: {
  readonly rows: readonly ImportRow[];
  readonly skipped: number;
  readonly chosen: ReadonlySet<number>;
  readonly busy: boolean;
  readonly onToggle: (index: number, on: boolean) => void;
  readonly onImport: () => void;
}) {
  return (
    <>
      <AppText className="text-sm text-foreground-muted">
        {props.rows.length} items{props.skipped ? ` · ${props.skipped} with no value to keep` : ""}
      </AppText>
      <SettingsSection>
        {props.rows.map((row, index) => (
          <SettingsSwitchRow
            key={index}
            label={row.name}
            subtitle={row.detail}
            value={props.chosen.has(index)}
            disabled={props.busy}
            onValueChange={(on) => props.onToggle(index, on)}
          />
        ))}
      </SettingsSection>
      <Button
        label={props.busy ? "Importing…" : `Import ${props.chosen.size} items`}
        tone="primary"
        fullWidth
        disabled={props.busy || props.chosen.size === 0}
        onPress={props.onImport}
      />
    </>
  );
}

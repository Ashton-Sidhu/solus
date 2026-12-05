import type { HostApi } from "@solus/client-core/host-api";
import type { VaultItem, VaultState } from "@solus/contracts/vault-items";
import { errorMessage, isUnsupportedMethodError } from "@solus-mobile/features/settings/integrations";
import { useState } from "react";
import * as Dialog from "../components/ui/Dialog";
import { useSettingsEnvironmentMenu } from "../features/settings/components/SettingsEnvironmentFilterHeader";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { useSolusSettingsFilter } from "../features/settings/settings-environment-filter";
import { Note } from "./SettingsFeedback";
import { SettingsPage } from "./SettingsPages";
import { useVault } from "./vault";
import { itemDetail, isVaultRefusal, onePasswordLine, protectionLine } from "./vault-settings";
import { VaultImportSheet } from "./VaultImportSheet";
import { VaultItemSheet } from "./VaultItemSheet";
import { OnePasswordLinkSheet, OnePasswordTokenSheet } from "./VaultOnePassword";

/**
 * Settings → Vault (docs/plans/password-vault.md §10): the credentials that the
 * machine owner keeps on each selected host, for agents and apps. Names only;
 * a value shows only on a reveal, and only in the item's sheet.
 */
export function VaultSettings() {
  const menu = useSettingsEnvironmentMenu();
  const { scopedTargets } = useSolusSettingsFilter();
  return (
    <SettingsPage title="Vault" menus={[menu]}>
      {!scopedTargets.length && <Note>Select a connected environment.</Note>}
      {scopedTargets.map((host) => (
        <HostVault key={host.environmentId} id={host.environmentId} label={host.environmentLabel} />
      ))}
    </SettingsPage>
  );
}

const LOCK = { ios: "lock", android: "lock" } as const;

type OpenSheet =
  | { readonly kind: "item"; readonly item: VaultItem | null }
  | { readonly kind: "token" | "link" }
  | { readonly kind: "import"; readonly source: "csv" | "1password" }
  | null;

function HostVault({ id, label }: { id: string; label: string }) {
  const vault = useVault(id);
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const state = vault.data;
  if (!state || !vault.api) {
    const error = vault.data ? null : vault.error;
    return (
      <SettingsSection title={label}>
        {!error ? (
          <Note>Reading the vault…</Note>
        ) : isVaultRefusal(error) ? (
          <Note>Only the owner of this machine can use its vault.</Note>
        ) : isUnsupportedMethodError(error) ? (
          <Note>This host has no vault. Update Solus on it.</Note>
        ) : (
          <>
            <Note>{error}</Note>
            <SettingsRow icon="arrow.clockwise" label="Try again" onPress={vault.refresh} />
          </>
        )}
      </SettingsSection>
    );
  }
  const api = vault.api;
  const protection = protectionLine(state.protection);
  return (
    <>
      <SettingsSection title={label}>
        {state.items.length === 0 ? (
          <Note>The vault is empty. Add an item, link or import one from 1Password, or import a CSV file.</Note>
        ) : (
          state.items.map((item) => (
            <SettingsRow
              key={item.id}
              icon={item.kind === "linked" ? "link" : LOCK}
              label={item.name}
              value={[itemDetail(item), item.alwaysAllowAgents ? "Always allowed for agents" : null].filter(Boolean).join(" · ")}
              valuePosition="below"
              onPress={() => setSheet({ kind: "item", item })}
            />
          ))
        )}
        <SettingsRow icon="plus" label="Add item" onPress={() => setSheet({ kind: "item", item: null })} />
        <SettingsRow icon="tray.and.arrow.down" label="Import a CSV file" onPress={() => setSheet({ kind: "import", source: "csv" })} />
        <SettingsRow
          icon={protection.isWarning ? "exclamationmark.triangle" : LOCK}
          label={protection.isWarning ? "Key protection: file only" : "Key protection"}
          value={protection.text}
          valuePosition="below"
        />
      </SettingsSection>
      <OnePasswordSection
        api={api}
        state={state}
        hostLabel={label}
        refresh={vault.refresh}
        onConnect={() => setSheet({ kind: "token" })}
        onLink={() => setSheet({ kind: "link" })}
        onImport={() => setSheet({ kind: "import", source: "1password" })}
      />
      {sheet?.kind === "item" ? (
        <VaultItemSheet
          api={api}
          item={sheet.item ? (state.items.find((item) => item.id === sheet.item?.id) ?? sheet.item) : null}
          items={state.items}
          refresh={vault.refresh}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet?.kind === "token" ? (
        <OnePasswordTokenSheet api={api} refresh={vault.refresh} onClose={() => setSheet(null)} />
      ) : null}
      {sheet?.kind === "link" ? (
        <OnePasswordLinkSheet api={api} items={state.items} refresh={vault.refresh} onClose={() => setSheet(null)} />
      ) : null}
      {sheet?.kind === "import" ? (
        <VaultImportSheet api={api} source={sheet.source} refresh={vault.refresh} onClose={() => setSheet(null)} />
      ) : null}
    </>
  );
}

function OnePasswordSection(props: {
  readonly api: HostApi;
  readonly state: VaultState;
  readonly hostLabel: string;
  readonly refresh: () => void;
  readonly onConnect: () => void;
  readonly onLink: () => void;
  readonly onImport: () => void;
}) {
  const onePassword = props.state.onePassword;
  const [busy, setBusy] = useState(false);
  const disconnect = () =>
    Dialog.confirm({
      title: "Disconnect 1Password?",
      message: `Linked items on ${props.hostLabel} stay in the vault, but agents and apps cannot read them until you connect again.`,
      confirmText: "Disconnect",
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        props.api
          .vaultOnePasswordDisconnect()
          .then(props.refresh)
          .catch((error: unknown) => Dialog.alert("Could not disconnect 1Password", errorMessage(error)))
          .finally(() => setBusy(false));
      },
    });
  return (
    <SettingsSection title="1Password">
      <Note>{onePasswordLine(onePassword)}</Note>
      {onePassword.status === "not-connected" ? (
        <SettingsRow icon="link" label="Connect a service account" onPress={props.onConnect} />
      ) : (
        <>
          {onePassword.status === "connected" ? (
            <>
              <SettingsRow icon="link" label="Link a 1Password item" onPress={props.onLink} />
              <SettingsRow icon="tray.and.arrow.down" label="Import from 1Password" onPress={props.onImport} />
            </>
          ) : (
            <SettingsRow icon="arrow.clockwise" label="Connect with a service account token" onPress={props.onConnect} />
          )}
          <SettingsRow icon="xmark" label="Disconnect" disabled={busy} onPress={disconnect} />
        </>
      )}
    </SettingsSection>
  );
}

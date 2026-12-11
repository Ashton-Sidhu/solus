import type { HostApi } from "@solus/client-core/host-api";
import { isWaitingForHost } from "@solus/client-core/host-readiness";
import type { DirectoryEntry } from "@solus/contracts/types";
import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle, type Settled } from "@solus-mobile/lib/settle";
import { resolvePastedPath } from "@solus-mobile/lib/shared/path";
import { msg } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";

const KEYS_FOLDER = "~/.ssh/";

function parentFolder(folder: string): string | null {
  const end = folder.lastIndexOf("/", folder.length - 2);
  return end < 0 ? null : folder.slice(0, end + 1);
}

interface FolderRead {
  readonly api: HostApi;
  readonly sessionGeneration: number;
  readonly folder: string;
}

async function listHostFolder(
  hostId: string,
  api: HostApi,
  folder: string,
): Promise<readonly DirectoryEntry[]> {
  if (!solus.connections.may(hostId, "host.use"))
    throw new Error("The project host is unavailable.");
  const result = await api.listDirectory(folder, true);
  if (result.error) throw new Error(result.error);
  return result.entries.sort(
    (a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name),
  );
}

export function IdentityFileField(props: {
  readonly hostId: string | null;
  readonly hostLabel: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly error: string | null;
  readonly disabled?: boolean;
}) {
  const [isBrowsing, setIsBrowsing] = useState(false);
  const hostId = props.hostId;
  return (
    <View className="gap-2">
      <Text className="px-1 text-sm font-t3-medium text-foreground-muted">Identity file (optional)</Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          accessibilityLabel="Identity file"
          className="flex-1"
          placeholder="~/.ssh/my-key.pem"
          value={props.value}
          onChangeText={(text) => props.onChangeText(resolvePastedPath(props.value, text))}
          editable={!props.disabled}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
        />
        <Button
          label={isBrowsing ? "Close" : "Browse"}
          size="compact"
          tone="secondary"
          disabled={props.disabled || !hostId}
          onPress={() => setIsBrowsing(!isBrowsing)}
        />
      </View>
      {props.error ? (
        <Text accessibilityRole="alert" className="px-1 text-sm text-danger-foreground">
          {props.error}
        </Text>
      ) : (
        <Text className="px-1 text-sm text-foreground-muted">
          A private key on {props.hostLabel}, as with ssh -i. Empty: its SSH keys and ~/.ssh/config.
        </Text>
      )}
      {isBrowsing && hostId ? (
        <KeyFileBrowser
          key={hostId}
          hostId={hostId}
          onChoose={(path) => {
            props.onChangeText(path);
            setIsBrowsing(false);
          }}
        />
      ) : null}
    </View>
  );
}

function KeyFileBrowser(props: { readonly hostId: string; readonly onChoose: (path: string) => void }) {
  const { hostId } = props;
  const [folder, setFolder] = useState(KEYS_FOLDER);
  const [answer, setAnswer] = useState<{
    readonly read: FolderRead;
    readonly listing: Settled<readonly DirectoryEntry[]>;
  } | null>(null);
  const readiness = useListened(
    solus.connections.changes,
    () => solus.connections.state(hostId)?.readiness ?? null,
  );
  const api = useListened(solus.connections.changes, () =>
    solus.connections.state(hostId)?.readiness === "ready"
      ? (solus.connections.existing(hostId)?.api ?? null)
      : null,
  );
  const sessionGeneration = useListened(
    solus.connections.changes,
    () => solus.connections.state(hostId)?.sessionGeneration ?? 0,
  );
  const mayRead = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.files.read"),
  );
  const isConnecting = readiness !== null && isWaitingForHost(readiness);
  const canRead = api !== null && mayRead;
  useEffect(() => {
    if (!api || !mayRead) return;
    const read = { api, sessionGeneration, folder };
    let isCurrent = true;
    void settle(() => listHostFolder(hostId, api, folder)).then((listing) => {
      if (isCurrent) setAnswer({ read, listing });
    });
    return () => {
      isCurrent = false;
    };
  }, [hostId, api, mayRead, sessionGeneration, folder]);
  const listing =
    canRead &&
    answer !== null &&
    answer.read.api === api &&
    answer.read.sessionGeneration === sessionGeneration &&
    answer.read.folder === folder
      ? answer.listing
      : null;
  const entries = listing?.ok ? listing.value : [];
  const parent = parentFolder(folder);
  return (
    <View className="gap-2">
      {!canRead && !isConnecting ? (
        <ErrorBanner
          message={
            api ? "This connection cannot browse host files." : "Reconnect to this environment."
          }
        />
      ) : null}
      {listing && !listing.ok ? (
        <ErrorBanner
          message={
            errorDisplayMessage(listing.error, m) ?? m(msg("The environment request failed."))
          }
        />
      ) : null}
      <ListSection title={folder}>
        {isConnecting || (canRead && listing === null) ? (
          <View className="items-center py-5">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
          </View>
        ) : null}
        {parent ? (
          <BrowseRow label=".." icon="arrow.turn.left.up" isFirst onPress={() => setFolder(parent)} />
        ) : null}
        {entries.map((entry, index) => (
          <BrowseRow
            key={entry.path}
            label={entry.name}
            icon={entry.isDir ? "folder" : "doc"}
            isFirst={index === 0 && !parent}
            onPress={() =>
              entry.isDir ? setFolder(`${folder}${entry.name}/`) : props.onChoose(entry.path)
            }
          />
        ))}
        {listing?.ok && entries.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-foreground-muted">This folder is empty.</Text>
        ) : null}
      </ListSection>
    </View>
  );
}

function BrowseRow(props: {
  readonly label: string;
  readonly icon: "arrow.turn.left.up" | "folder" | "doc";
  readonly isFirst: boolean;
  readonly onPress: () => void;
}) {
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={props.isFirst ? "bg-grouped-card" : "border-t border-border-subtle bg-grouped-card"}
    >
      <ListRowLayout icon={props.icon} label={props.label} />
    </RowPressable>
  );
}

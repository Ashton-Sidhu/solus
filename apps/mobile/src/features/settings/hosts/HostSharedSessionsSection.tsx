import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import { useGT } from "gt-react-native";
import type { HostApi } from "@solus/client-core/host-api";
import {
  linkSettingsSummary,
  sharedSessionTitle,
  sharedSessionsRefreshDelay,
} from "@solus/client-core/share-link-summary";
import type { SharedSessionLink } from "@solus/contracts/sharing";
import { useListened } from "@solus-mobile/app/app-context";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { solus } from "../../../runtime";
import { SettingsSection } from "../components/SettingsSection";
import { Note } from "../SettingsFeedback";
import { useHostSettingsRead } from "../use-host-settings-read";

const ROWS_SHOWN = 5;
const ROWS_STEP = 20;

const readSharedSessions = async (api: HostApi) => ({
  shared: await api.shareSessionLinks(),
  readAt: Date.now(),
});

export function HostSharedSessionsSection({ hostId }: { readonly hostId: string }) {
  const gt = useGT();
  const isSupported = useListened(
    solus.connections.changes,
    () =>
      solus.connections.existing(hostId)?.facts.value("capabilities")?.shareSessionLinks === true &&
      solus.connections.may(hostId, "host.use"),
  );
  const { api, data, error, refresh } = useHostSettingsRead(
    hostId,
    readSharedSessions,
    "share.changed",
    isSupported,
  );
  const [ended, setEnded] = useState<ReadonlySet<string>>(() => new Set());
  const [rowsLimit, setRowsLimit] = useState(ROWS_SHOWN);
  const refreshDelay = data ? sharedSessionsRefreshDelay(data.shared) : null;
  useEffect(() => {
    if (refreshDelay === null) return;
    const timer = setTimeout(refresh, refreshDelay);
    return () => clearTimeout(timer);
  }, [data, refreshDelay, refresh]);
  if (!isSupported || !api) return null;

  const stopSharing = async (link: SharedSessionLink) => {
    setEnded((current) => new Set(current).add(link.linkId));
    try {
      await api.shareSetLink({
        resource: { kind: "session", id: link.sessionId },
        role: null,
        linkId: link.linkId,
      });
    } catch (cause) {
      setEnded((current) => new Set([...current].filter((linkId) => linkId !== link.linkId)));
      Alert.alert(gt("Could not stop sharing"), errorMessage(cause));
    }
    refresh();
  };

  const links = data?.shared.links ?? [];
  const hiddenCount = links.length - Math.min(links.length, rowsLimit);
  return (
    <SettingsSection
      title={gt("Shared sessions")}
      footer={gt("Anyone with the link can open these sessions. Stop sharing ends the link and disconnects its guests.")}
    >
      {error ? (
        <>
          <Note>{error}</Note>
          <ListActionRow label={gt("Try again")} onPress={refresh} />
        </>
      ) : !data ? (
        <Note>{gt("Reading shared sessions…")}</Note>
      ) : links.length === 0 ? (
        <Note>{gt("No session is shared by link.")}</Note>
      ) : (
        links.slice(0, rowsLimit).map((link, index) => {
          const title = sharedSessionTitle(link);
          return (
            <View key={link.linkId} className={index > 0 ? "border-t border-border-subtle" : undefined}>
              <ListRowLayout
                label={title}
                description={linkSettingsSummary(link, data.readAt)}
                accessory={
                  <Button
                    label={gt("Stop sharing")}
                    accessibilityLabel={gt("Stop sharing {title}", { title })}
                    size="compact"
                    tone="danger"
                    loading={ended.has(link.linkId)}
                    onPress={() => void stopSharing(link)}
                  />
                }
              />
            </View>
          );
        })
      )}
      {!error && hiddenCount > 0 ? (
        <ListActionRow
          label={gt("Show {count} more", { count: Math.min(hiddenCount, ROWS_STEP) })}
          onPress={() => setRowsLimit(rowsLimit + ROWS_STEP)}
        />
      ) : null}
    </SettingsSection>
  );
}

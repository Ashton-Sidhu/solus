import { useHostDisplay } from "../../lib/use-host-display";
import { Fragment, useEffect, useState } from "react";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  sharingAccessHost,
  sharingAccessHosts,
} from "@solus-mobile/features/settings/sharing-access";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "./components/SettingsSection";
import { useSolusSettingsFilter } from "./settings-environment-filter";
import { hostRows } from "../layout/workspace/host-stores";
import { useListened } from "@solus-mobile/app/app-context";
import { AppAddressesSection } from "./outside-apps/AppAddressesSection";
import { AllHostsAvailability } from "./hosts/AllHostsAvailability";
import { HostAvailabilitySection } from "./hosts/HostAvailabilitySection";
import { HostDevicesSection } from "./hosts/HostDevicesSection";
import { HostSharedSessionsSection } from "./hosts/HostSharedSessionsSection";
import { ApproveSignInSection, OutsideAppsSection } from "./outside-apps/OutsideAppsSection";
import { Note } from "./SettingsFeedback";
import { SettingsPage } from "./SettingsPages";
import { solus } from "../../runtime";

const ALL_HOSTS = "all";

export function SharingAccessSettings({
  route,
}: StaticScreenProps<{ environmentId?: string } | undefined>) {
  const rows = useListened(hostRows.changes, hostRows.rows);
  const { selectedIds } = useSolusSettingsFilter();
  const [chosen, setChosen] = useState<string | null>(null);
  const display = useHostDisplay();
  const hosts = sharingAccessHosts(rows);
  const listedHosts = display.rows(hosts, (host) => host.id);
  const isAllHosts = chosen === ALL_HOSTS && listedHosts.length > 1;
  const hostId = isAllHosts ? null : sharingAccessHost(hosts, {
    chosen,
    linked: route.params?.environmentId ?? null,
    scoped: selectedIds?.size === 1 ? [...selectedIds][0]! : null,
  });
  const host = hosts.find((entry) => entry.id === hostId);
  useEffect(() => {
    if (hostId) void solus.hostAccess.load(hostId);
  }, [hostId]);
  return (
    <SettingsPage title="Sharing & access">
      <SettingsSection title="Host">
        {hosts.length === 0 ? (
          <Note>Connect to a host to share it.</Note>
        ) : (
          <>
            {listedHosts.length > 1 ? (
              <ListChoiceRow
                label="All hosts"
                description="Change several hosts at once"
                selected={isAllHosts}
                onPress={() => setChosen(ALL_HOSTS)}
              />
            ) : null}
            {listedHosts.map((entry, index) => (
              <ListChoiceRow
                key={entry.id}
                label={entry.label}
                separated={index > 0 || listedHosts.length > 1}
                selected={entry.id === hostId}
                onPress={() => setChosen(entry.id)}
              />
            ))}
          </>
        )}
      </SettingsSection>
      {isAllHosts ? <AllHostsAvailability hosts={listedHosts} /> : null}
      {host ? (
        <Fragment key={host.id}>
          <HostAvailabilitySection
            hostId={host.id}
            isConnected={solus.connections.readiness(host.id).readiness === "ready"}
          />
          <OutsideAppsSection hostId={host.id} hostName={host.label} />
          <AppAddressesSection hostId={host.id} hostName={host.label} />
          <HostDevicesSection hostId={host.id} />
          <HostSharedSessionsSection hostId={host.id} />
          <ApproveSignInSection hostId={host.id} />
        </Fragment>
      ) : null}
    </SettingsPage>
  );
}

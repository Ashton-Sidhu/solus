import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { useHostAccounts } from "./host-accounts";

export function HostAccountsSection() {
  const hostAccounts = useHostAccounts();
  if (hostAccounts.length === 0) return null;
  return (
    <SettingsSection title="Hosts">
      {hostAccounts.map((host) => (
        <SettingsRow key={host.hostId} icon="desktopcomputer" label={host.label} value={host.text} />
      ))}
    </SettingsSection>
  );
}

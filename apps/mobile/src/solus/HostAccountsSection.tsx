import { useNavigation } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { settingsDefinitions } from "@solus/client-core/settings-definitions";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { useHostAccounts } from "./host-accounts";

export function HostAccountsSection() {
  const navigation = useNavigation();
  const hostAccounts = useHostAccounts();
  if (hostAccounts.length === 0) return null;
  const definition = settingsDefinitions["account.section-hosts"];
  return (
    <SettingsSection title={definition.label} footer={definition.description}>
      {hostAccounts.map((host) => (
        <SettingsRow
          key={host.hostId}
          icon="desktopcomputer"
          label={host.label}
          value={host.text}
          onPress={() => navigation.navigate("SettingsSharingAccess", { environmentId: EnvironmentId.make(host.hostId) })}
        />
      ))}
    </SettingsSection>
  );
}

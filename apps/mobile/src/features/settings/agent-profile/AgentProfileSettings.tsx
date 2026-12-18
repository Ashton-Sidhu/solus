import { McpStartupServers } from "./McpStartupServers";
import { useHostDisplay } from "../../../lib/use-host-display";
import { useState } from "react";
import { Alert } from "react-native";
import { useNavigation } from "@react-navigation/native";
import {
  agentProfileKeyOf,
  type AgentProfileKey,
} from "@solus/contracts/agent-profile";
import {
  entryKeyLabel,
  entryValueText,
  hostProfileText,
  modelInstructionChoices,
} from "@solus-mobile/features/settings/lib/agent-profile-entries";
import { SettingsPage, TextSetting } from "../SettingsPages";
import { AppText, AppTextInput } from "../../../components/ui/AppText";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { CodexToolApprovals } from "./CodexToolApprovals";
import { InstalledMcpServers } from "./InstalledMcpServers";
import { AtlassianConnection } from "../connections/AtlassianConnection";
import { useAgentProfile } from "./use-agent-profile";

export function AgentProfileSettings() {
  const display = useHostDisplay();
  const profile = useAgentProfile();
  const navigation = useNavigation();
  const [address, setAddress] = useState("");
  const [modelId, setModelId] = useState("");
  const [checking, setChecking] = useState(false);
  const remove = (label: string, keys: AgentProfileKey[]) =>
    Alert.alert(
      "Remove " + label + "?",
      "This removes the entry from your synced profile.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => profile.removeKeys(keys),
        },
      ],
    );
  const entries = [
    ...profile.parts.handWrittenSkills.map((s) => ({
      label: s.name,
      keys: s.keys,
    })),
    ...[
      ...profile.parts.registrySkills,
      ...profile.parts.integrations,
      ...profile.parts.files,
    ].map((entry) => {
      const key = agentProfileKeyOf(entry);
      return { label: entryKeyLabel(key), keys: [key] };
    }),
  ];
  return (
    <SettingsPage title="Agent profile">
      <SettingsSection title="Profile entries">
        {entries.length === 0 && (
          <AppText className="px-4 py-3 text-foreground-muted">
            No skills, servers, or files in this profile.
          </AppText>
        )}
        {entries.map((entry) => (
          <SettingsRow
            key={entry.keys[0]}
            icon="trash"
            label={entry.label}
            onPress={() => remove(entry.label, entry.keys)}
          />
        ))}
      </SettingsSection>
      {profile.status.conflicts.map((c) => (
        <SettingsSection key={c.key} title={entryKeyLabel(c.key)}>
          <SettingsRow
            icon="iphone"
            label="Keep this device’s value"
            value={entryValueText(c.mine, c.key)}
            onPress={() =>
              profile.sync.profileEngine.resolveConflict(c.key, "keep-mine")
            }
          />
          <SettingsRow
            icon="cloud"
            label="Use synced value"
            value={entryValueText(c.theirs, c.key)}
            onPress={() =>
              profile.sync.profileEngine.resolveConflict(c.key, "take-theirs")
            }
          />
        </SettingsSection>
      ))}
      {profile.connectedHosts.map(host => <McpStartupServers key={host.hostId} hostId={host.hostId} />)}
      <SettingsSection title="Environment for skills and servers">
        {profile.connectedHosts.length === 0 && (
          <SettingsRow
            icon="desktopcomputer"
            label="Connect an environment"
            target="SettingsEnvironments"
          />
        )}
        {display.rows(profile.connectedHosts, (host) => host.hostId).map((h) => (
          <SettingsRow
            key={h.hostId}
            icon={
              h.hostId === profile.toolHost?.hostId
                ? "checkmark"
                : "desktopcomputer"
            }
            label={h.label}
            value={h.address ?? undefined}
            onPress={() => profile.chooseToolHost(h.hostId)}
          />
        ))}
      </SettingsSection>
      <SettingsSection title="Skills" footer={profile.toolHost ? undefined : "Connect an environment to find skills."}>
        <SettingsRow
          icon="plus"
          label="Add a skill"
          disabled={!profile.toolHost}
          onPress={() => {
            if (profile.toolHost) navigation.navigate("SettingsAddSkill", { hostId: profile.toolHost.hostId });
          }}
        />
      </SettingsSection>
      {profile.toolHost && <CodexToolApprovals hostId={profile.toolHost.hostId} hostLabel={profile.toolHost.label} />}
      {profile.toolHost && <InstalledMcpServers key={profile.toolHost.hostId} hostId={profile.toolHost.hostId} hostLabel={profile.toolHost.label} />}
      <SettingsSection title="Add a data connection">
        <AppTextInput
          accessibilityLabel="Server address or config"
          placeholder="Server URL or JSON from a setup page"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={address}
          onChangeText={setAddress}
          className="mx-4 my-3 min-h-10 rounded-xl px-3 py-2"
        />
        <SettingsRow
          label={checking ? "Checking address…" : "Check and add server"}
          icon="plus"
          disabled={!profile.toolHost || !address.trim() || checking}
          onPress={async () => {
            setChecking(true);
            try {
              const error = await profile.addServer(address);
              if (error) Alert.alert("Could not add server", error);
              else setAddress("");
            } finally {
              setChecking(false);
            }
          }}
        />
      </SettingsSection>
      <AtlassianConnection host={profile.toolHost} addServer={profile.addServer} />
      <SettingsSection title="Instructions by model">
        {modelInstructionChoices(profile.modelInstructions).map((m) => (
          <SettingsRow
            key={m.model}
            icon={modelId === m.model ? "checkmark" : "circle"}
            label={m.label}
            value={m.providerLabel}
            onPress={() => setModelId(m.model)}
          />
        ))}
      </SettingsSection>
      {modelId !== "" && (
        <TextSetting
          key={modelId}
          label="Model instructions"
          value={profile.modelInstructions[modelId] ?? ""}
          save={(text) => {
            if (profile.saveModelInstructions(modelId, text) === "invalid")
              throw new Error("Instructions exceed the allowed length.");
          }}
        />
      )}
      {display.rows(profile.hosts, (host) => host.hostId).map((h) => (
        <SettingsSection key={h.hostId} title={h.label}>
          <AppText className="px-4 py-3 text-foreground-muted">
            {hostProfileText(h.state.status, h.state.error, (ms) =>
              new Date(ms).toLocaleString(),
            )}
          </AppText>
          <SettingsRow
            icon="arrow.clockwise"
            label="Pull profile from account"
            disabled={
              !h.connected ||
              h.state.busy ||
              profile.status.state === "signed-out"
            }
            onPress={() => void profile.sync.pull(h.hostId)}
          />
        </SettingsSection>
      ))}
    </SettingsPage>
  );
}

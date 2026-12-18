import { useEffect, useState } from "react";
import { Alert, Linking, View } from "react-native";
import { useListened } from "@solus-mobile/app/app-context";
import { AgentAuthFlow } from "@solus-mobile/features/conversation/agent-auth-flow";
import type { HostConnection } from "@solus-mobile/features/hosts/host-connections";
import type { McpStartupIssue } from "@solus/contracts/agent-auth";
import { AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { useHostRead } from "../use-host-settings-read";

export function McpStartupServers({ hostId, summary = false }: { hostId: string; summary?: boolean }) {
  const read = useHostRead(solus.settingsReads.mcpStartup, hostId, null);
  const connection = solus.connections.existing(hostId);
  if (!read.api || !connection || !read.data?.length) return null;
  const count = read.data.filter(issue => issue.status !== "disabled").length;
  const label = solus.connections.nameOf(hostId) ?? hostId;
  const title = label + " · " + count + (count === 1 ? " MCP startup issue" : " MCP startup issues");
  if (summary) return count ? (
    <SettingsSection>
      <SettingsRow icon="exclamationmark.triangle" label={title} target="SettingsAgentProfile" />
    </SettingsSection>
  ) : null;
  return (
    <SettingsSection
      title={count ? title : `Disabled MCP servers on ${label}`}
      footer="Disabling a server affects only the listed folder in Solus. The agent’s configuration stays unchanged."
    >
      <ServerActions key={connection.state.sessionGeneration} connection={connection} issues={read.data} />
    </SettingsSection>
  );
}

function ServerActions({ connection, issues }: { connection: HostConnection; issues: McpStartupIssue[] }) {
  const [flow, setFlow] = useState<AgentAuthFlow | null>(null);
  useEffect(() => {
    const auth = new AgentAuthFlow({ connection, notice: message => Alert.alert(message) });
    setFlow(auth);
    return () => auth.close();
  }, [connection]);
  return (
    <>
      {issues.map(issue => {
        const { target, status } = issue;
        const provider = target.provider === "codex" ? "Codex" : "Claude";
        const state = status === "disabled" ? "Disabled" : status === "needs-auth" ? "Sign in required" : "Failed to start";
        const action = status === "disabled" ? "Enable" : "Disable";
        return (
          <ListRowLayout
            key={JSON.stringify(target)}
            label={target.server}
            description={[state, provider, target.cwd].join(" · ")}
            meta={
              <View className="flex-row flex-wrap items-center gap-2 pt-1">
                {status !== "disabled" && (
                  <Button
                    label="Sign in"
                    accessibilityLabel={`Sign in to ${target.server} for ${provider} in ${target.cwd}`}
                    size="compact"
                    disabled={!flow}
                    onPress={() => void flow?.run({ kind: "mcp-login", provider: target.provider, server: target.server }, target.cwd)}
                  />
                )}
                <Button
                  label={action}
                  accessibilityLabel={`${action} ${target.server} for ${provider} in ${target.cwd}`}
                  size="compact"
                  tone="text"
                  onPress={() => void connection.api.mcpStartupToggle(issue).catch(error => Alert.alert("Could not change the server", String(error)))}
                />
              </View>
            }
          />
        );
      })}
      {flow && <SignIn flow={flow} />}
    </>
  );
}

function SignIn({ flow }: { flow: AgentAuthFlow }) {
  const view = useListened(flow.changes, flow.snapshot);
  const [value, setValue] = useState("");
  useEffect(() => { setValue(""); }, [view.step]);
  if (view.step === "closed") return null;
  return (
    <>
      <ListRowLayout label={view.title} description={view.step === "finished" ? view.message : view.step === "waiting" ? view.error ?? undefined : undefined} />
      {(view.step === "waiting" || view.step === "finished") && view.url && (
        <SettingsRow icon="person.crop.circle" label="Open sign-in page" onPress={() => void Linking.openURL(view.url!).catch(error => Alert.alert(String(error)))} />
      )}
      {view.step === "waiting" && view.input && (
        <>
          <AppTextInput className="px-4 py-2" autoCapitalize="none" autoCorrect={false} value={value} onChangeText={setValue}
            placeholder={view.input === "code" ? "Sign-in code" : "Redirect URL"} />
          <SettingsRow icon="checkmark" label="Submit" disabled={view.busy || !value.trim()} onPress={() => { void flow.submit(value); setValue(""); }} />
        </>
      )}
      <SettingsRow icon="xmark" label={view.step === "finished" ? "Close" : "Cancel"} onPress={() => { setValue(""); void flow.cancel(); }} />
    </>
  );
}

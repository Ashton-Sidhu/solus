import { StackActions, useNavigation } from "@react-navigation/native";
import type { Integration, IntegrationConnection } from "@solus/contracts/integration-types";
import { COMMAND_ADMIN_ONLY, commandLineText } from "@solus/contracts/integrations/command-server";
import { INTEGRATION_OAUTH_LOOPBACK_URL } from "@solus/contracts/integrations/oauth-callback";
import type { SetupHandoff } from "@solus/contracts/integrations/setup-handoff";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import {
  type ConnectRequest,
  connectRequestKey,
  type IntegrationConnectRequest,
} from "@solus-mobile/features/integrations/connect-requests";
import {
  connectionMap,
  type ConnectionListState,
  InstalledIntegration,
} from "@solus-mobile/features/settings/integrations";
import { HOME_FOLDER_PATH } from "@solus-mobile/features/workspace/folder-choices";
import { shownValue } from "@solus-mobile/lib/host-query";
import { settle } from "@solus-mobile/lib/settle";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { solus } from "../../runtime";
import { folderChoices } from "../layout/workspace/host-stores";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { useHostRead } from "../settings/use-host-settings-read";
import { createNewTaskDraft, setComposerDraftText } from "./composer-drafts";
import { CustomServerForm } from "./CustomServerForm";
import { IntegrationSignInForm, OAuthClientForm } from "./IntegrationSignInForm";
import { WorkCommandText } from "./rows/work-code-text";
import { useHostConnectionView } from "./session-screen-answers";

type Handoff = (handoff: SetupHandoff) => void;

interface Row {
  readonly request: ConnectRequest;
  readonly integration: Integration | undefined;
  readonly connection: IntegrationConnection | undefined;
  readonly connected: boolean;
}

function needsApproval(hostId: string, integration: Integration): boolean | null {
  const { mcpProcess } = solus.settingsReads;
  const process = shownValue(mcpProcess.stateOf(mcpProcess.key(hostId, integration.id)));
  return process ? process.facts.needsApproval === true : null;
}

function isConnected(hostId: string, integration: Integration, connection: IntegrationConnection | undefined): boolean {
  if (integration.launch && needsApproval(hostId, integration) !== false) return false;
  return new InstalledIntegration(integration).canListTools(connection);
}

function connectedLabels(labels: readonly string[]): string {
  if (labels.length < 3) return labels.join(" and ");
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

export function ConnectRequestCard({ store }: { readonly store: ConversationStore }) {
  const { hostId, run } = store.controller;
  const { connectRequests } = solus;
  const requests = useListened(connectRequests.changes, () => connectRequests.requestsFor(hostId, run.sessionId));
  const mayDrive = useListened(store.meta, () => store.controller.mayDrive);
  if (requests.length === 0 || !mayDrive) return null;
  return <OpenRequests store={store} requests={requests} />;
}

function OpenRequests({ store, requests }: {
  readonly store: ConversationStore;
  readonly requests: readonly ConnectRequest[];
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { hostId, run } = store.controller;
  const { connectRequests, settingsReads } = solus;
  const host = useHostConnectionView(hostId);
  const mayUse = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.use"));
  const ready = host.phase === "connected" && mayUse;
  const servers = useHostRead(settingsReads.mcpServers, hostId, null);
  const connections = useHostRead(settingsReads.mcpConnections, hostId, null);
  const byIntegration = useMemo(() => connectionMap(connections.data ?? []), [connections.data]);
  const rowOf = (request: ConnectRequest): Row => {
    if (request.kind === "custom-server") return { request, integration: undefined, connection: undefined, connected: false };
    const integration = servers.data?.find((server) => server.id === request.integrationId);
    const connection = byIntegration.get(request.integrationId);
    return { request, integration, connection, connected: !!integration && !!connections.data && isConnected(hostId, integration, connection) };
  };
  useListened(settingsReads.mcpProcess.changes, () => requests.filter((request) => rowOf(request).connected).length);
  const rows = requests.map(rowOf);
  const connected = rows.filter((row) => row.connected);
  const settled = connected.length === rows.length;
  const readError = ready ? servers.error ?? connections.error : undefined;

  const decline = () => connectRequests.decline(hostId, run.sessionId);
  const handOff: Handoff = (handoff) => {
    decline();
    const draftId = createNewTaskDraft({ environmentId: hostId, projectId: HOME_FOLDER_PATH });
    setComposerDraftText(draftId, handoff.prompt);
    const title = folderChoices.choice(hostId, HOME_FOLDER_PATH)?.folder.folderName ?? gt("Home folder");
    navigation.dispatch(StackActions.push("Thread", { draft: { draftId, title } }));
  };
  const continueRun = async () => {
    const labels = connected.map(({ request }) => request.name ?? "MCP server");
    connectRequests.dismiss(hostId, run.sessionId);
    const sent = await settle(() => store.controller.send(`${connectedLabels(labels)} connected — continue`));
    if (!sent.ok) Dialog.alert(gt("Could not send the message"), gt("Check the host connection and try again."));
  };

  return (
    <ScrollView
      className="mx-3 mb-2 max-h-72 grow-0 rounded-[20px] border border-border bg-screen"
      contentContainerClassName="gap-4 p-4"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      <AppText accessibilityLiveRegion="polite" accessibilityRole="header" className="font-t3-bold text-base">
        {settled
          ? gt("Connected")
          : requests.every((request) => request.kind === "custom-server")
            ? gt("Server address needed")
            : gt("Sign-in needed")}
      </AppText>
      {ready ? null : (
        <AppText className="text-sm text-foreground-muted">
          {mayUse ? gt("Reconnect to {host} to connect.", { host: host.label }) : gt("You cannot connect servers on {host}.", { host: host.label })}
        </AppText>
      )}
      {readError ? (
        <View className="gap-2">
          <AppText selectable className="text-sm text-danger-foreground">{readError}</AppText>
          <Button
            size="compact"
            label={gt("Retry")}
            onPress={() => {
              servers.refresh();
              connections.refresh();
            }}
          />
        </View>
      ) : null}
      {rows.map((row) => (
        <RequestRow
          key={connectRequestKey(row.request)}
          store={store}
          row={row}
          servers={servers.data}
          connections={connections.data ? { kind: "loaded", byIntegration } : { kind: "loading" }}
          failed={readError !== undefined}
          ready={ready}
          onHandoff={handOff}
        />
      ))}
      <View className="flex-row justify-end gap-2">
        <Button size="compact" tone="text" label={settled ? gt("Done") : gt("Not now")} onPress={decline} />
        {connected.length > 0 ? (
          <Button size="compact" tone={settled ? "contrast" : "secondary"} label={gt("Continue")} onPress={() => void continueRun()} />
        ) : null}
      </View>
    </ScrollView>
  );
}

function RequestRow({ store, row, servers, connections, failed, ready, onHandoff }: {
  readonly store: ConversationStore;
  readonly row: Row;
  readonly servers: readonly Integration[] | undefined;
  readonly connections: ConnectionListState;
  readonly failed: boolean;
  readonly ready: boolean;
  readonly onHandoff: Handoff;
}) {
  const gt = useGT();
  const { hostId, run } = store.controller;
  const { request, integration, connected } = row;
  const purpose = connected
    ? gt("Connected")
    : request.kind === "custom-server"
      ? gt("Add it, then sign in to use its tools.")
      : gt("Needed to use its tools.");
  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-3">
        <SymbolView
          name={connected ? "checkmark.circle.fill" : "link"}
          size={18}
          tintColorClassName={connected ? "accent-primary-text" : "accent-icon-muted"}
        />
        <View className="min-w-0 flex-1">
          <AppText className="font-t3-medium text-sm">{request.name ?? gt("MCP server")}</AppText>
          <AppText className="text-sm text-foreground-muted">{purpose}</AppText>
          {request.kind === "integration" && request.addedUrl ? (
            <AppText numberOfLines={1} className="text-xs text-foreground-muted">{request.addedUrl}</AppText>
          ) : null}
        </View>
      </View>
      {request.kind === "custom-server" ? (
        <CustomServerForm hostId={hostId} sessionId={run.sessionId} request={request} installed={servers} ready={ready} onHandoff={onHandoff} />
      ) : connected || failed ? null : integration && connections.kind === "loaded" ? (
        <IntegrationSteps
          hostId={hostId}
          request={request}
          integration={integration}
          connection={row.connection}
          connections={connections}
          ready={ready}
          onHandoff={onHandoff}
        />
      ) : ready ? (
        <AppText className="text-sm text-foreground-muted">
          {servers && !integration ? gt("This server is no longer on this host.") : gt("Checking your connection…")}
        </AppText>
      ) : null}
    </View>
  );
}

function IntegrationSteps({ hostId, request, integration, connection, connections, ready, onHandoff }: {
  readonly hostId: string;
  readonly request: IntegrationConnectRequest;
  readonly integration: Integration;
  readonly connection: IntegrationConnection | undefined;
  readonly connections: ConnectionListState;
  readonly ready: boolean;
  readonly onHandoff: Handoff;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const signIn = new InstalledIntegration(integration);
  const needsSignIn = !signIn.canListTools(connection);
  const handoff = signIn.setupHandoffFor(connection, { name: request.name, callbackUrl: INTEGRATION_OAUTH_LOOPBACK_URL });
  if (integration.auth.kind === "cli") {
    return (
      <View className="gap-3">
        <AppText className="text-sm text-foreground-muted">{gt("Set up {name} in Settings, then come back here.", { name: request.name })}</AppText>
        <Button label={gt("Open Settings")} tone="contrast" fullWidth onPress={() => openSettings(navigation, "SettingsAgentProfile")} />
      </View>
    );
  }
  return (
    <>
      {integration.launch ? (
        <CommandApproval hostId={hostId} integration={integration} needsValues={needsSignIn} ready={ready} />
      ) : null}
      {needsSignIn ? (
        signIn.needsOwnerClient ? (
          <OAuthClientForm hostId={hostId} integration={integration} ready={ready} />
        ) : (
          <IntegrationSignInForm
            hostId={hostId}
            integration={integration}
            status={connection ? signIn.status(connections).text : null}
            ready={ready}
          />
        )
      ) : null}
      {handoff ? <Button label={gt("Set up with an agent")} fullWidth disabled={!ready} onPress={() => onHandoff(handoff)} /> : null}
    </>
  );
}

function CommandApproval({ hostId, integration, needsValues, ready }: {
  readonly hostId: string;
  readonly integration: Integration;
  readonly needsValues: boolean;
  readonly ready: boolean;
}) {
  const gt = useGT();
  const process = useHostRead(solus.settingsReads.mcpProcess, hostId, integration.id);
  const { themeAppearance } = useAppearancePreferences();
  const mayRun = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.admin"));
  if (ready && process.error) {
    return (
      <View className="gap-2">
        <AppText selectable className="text-sm text-danger-foreground">{process.error}</AppText>
        <Button size="compact" label={gt("Retry")} onPress={process.refresh} />
      </View>
    );
  }
  if (!process.data) return <AppText className="text-sm text-foreground-muted">{gt("Checking your connection…")}</AppText>;
  if (!process.data.facts.needsApproval || !integration.launch) return null;
  return (
    <View className="gap-3">
      <AppText className="text-sm text-foreground-muted">
        {gt("This command runs on the host of this session. Read it before you approve it.")}
      </AppText>
      <View className="rounded-xl bg-subtle px-3 py-2">
        <WorkCommandText command={commandLineText(integration.launch)} theme={themeAppearance} />
      </View>
      {mayRun ? null : <AppText className="text-sm text-foreground-muted">{COMMAND_ADMIN_ONLY}</AppText>}
      <Button
        label={gt("Approve and start")}
        tone="contrast"
        fullWidth
        loading={process.data.isStarting}
        disabled={!ready || !mayRun || needsValues || process.isRefreshing}
        onPress={() => void solus.settingsReads.runMcpCommand(hostId, integration.id, "start")}
      />
    </View>
  );
}

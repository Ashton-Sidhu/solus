import { atlassianCliVersionText, type AtlassianCliSetup } from "@solus/contracts/atlassian-cli";
import {
  isUnsupportedMethodError,
  UNSUPPORTED_NOTE,
} from "@solus-mobile/features/settings/integrations";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { ListRowLayout } from "../components/ui/ListRowLayout";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Sheet } from "../components/ui/Sheet";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { atlassianRowDetail, currentStepKey, siteHost } from "./atlassian-cli-setup";
import { Waiting } from "./AtlassianCliParts";
import { AtlassianCliSteps, SiteList, type SetupFlow } from "./AtlassianCliSteps";
import { type AtlassianCli, rovoServerAddress, useAtlassianCli } from "./use-atlassian-cli";
import type { AgentProfileHostRow } from "./use-agent-profile";

const SERVER_ICON = "point.3.connected.trianglepath.dotted";

/**
 * The one Atlassian entry of the agent profile screen
 * (docs/plans/atlassian-cli-server.md, decision 1). It opens a sheet with the
 * two connection methods: the Rovo MCP server, which is added as each server
 * at an address is, or the Atlassian CLI, which Solus installs and signs in
 * on the chosen host. For a host that has the CLI server, the sheet shows its
 * setup or its connection.
 */
export function AtlassianConnection(props: {
  readonly host: AgentProfileHostRow | null;
  /** Today's add of a server at an address (`useAgentProfile`). Answers why when it could not. */
  readonly addServer: (address: string) => Promise<string | null>;
}) {
  if (!props.host) {
    return (
      <SettingsSection>
        <SettingsRow
          icon={SERVER_ICON}
          label="Atlassian"
          value={atlassianRowDetail(false, null)}
          valuePosition="below"
          disabled
        />
      </SettingsSection>
    );
  }
  return <AtlassianOnHost key={props.host.hostId} host={props.host} addServer={props.addServer} />;
}

function AtlassianOnHost(props: {
  readonly host: AgentProfileHostRow;
  readonly addServer: (address: string) => Promise<string | null>;
}) {
  const cli = useAtlassianCli(props.host.hostId);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <SettingsSection>
        <SettingsRow
          icon={SERVER_ICON}
          label="Atlassian"
          value={atlassianRowDetail(cli.integration !== null, cli.setup)}
          valuePosition="below"
          onPress={() => setIsOpen(true)}
        />
      </SettingsSection>
      {isOpen ? (
        <AtlassianSheet
          cli={cli}
          hostId={props.host.hostId}
          hostName={props.host.label}
          addServer={props.addServer}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </>
  );
}

function AtlassianSheet(props: {
  readonly cli: AtlassianCli;
  readonly hostId: string;
  readonly hostName: string;
  readonly addServer: (address: string) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const { cli } = props;
  const insets = useSafeAreaInsets();
  // These stay while the host is read again after a reconnect, which unmounts the steps.
  const flowRef = useRef<SetupFlow>({ continuesSetup: false, opensAtCode: false });
  const [usesApiToken, setUsesApiToken] = useState(false);
  const [openedCode, setOpenedCode] = useState<string | null>(null);

  const body = () => {
    if (cli.phase === "loading") return <Waiting text={`Reading ${props.hostName}`} />;
    if (cli.phase === "error") {
      return (
        <>
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {cli.error && isUnsupportedMethodError(cli.error) ? UNSUPPORTED_NOTE : cli.error}
          </AppText>
          <Button
            label="Try again"
            accessibilityLabel={`Read ${props.hostName} again`}
            tone="primary"
            onPress={() => cli.refresh()}
          />
        </>
      );
    }
    if (!cli.integration) {
      return (
        <MethodChoice
          hostName={props.hostName}
          onRovoServer={async () => {
            const address = await rovoServerAddress(props.hostId);
            if (address === null) {
              return `The catalog of ${props.hostName} does not list the Rovo MCP server. Enter its address below "Add an MCP server".`;
            }
            return props.addServer(address);
          }}
          onAtlassianCli={() => {
            // The tap asks for the whole setup: the sign-in follows the install, and its code opens Atlassian.
            flowRef.current = { continuesSetup: true, opensAtCode: true };
            return cli.add();
          }}
          onDone={props.onClose}
        />
      );
    }
    if (!cli.setup) return <Waiting text={`Reading ${props.hostName}`} />;
    if (currentStepKey(cli.setup) === null) {
      return <ConnectedServer cli={cli} setup={cli.setup} hostName={props.hostName} />;
    }
    return (
      <AtlassianCliSteps
        cli={cli}
        setup={cli.setup}
        hostName={props.hostName}
        flowRef={flowRef}
        usesApiToken={usesApiToken}
        onUsesApiToken={setUsesApiToken}
        openedCode={openedCode}
        onOpened={setOpenedCode}
      />
    );
  };

  return (
    <Sheet title="Atlassian" onClose={props.onClose}>
      <ScrollView
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        {body()}
      </ScrollView>
    </Sheet>
  );
}

type ConnectionMethod = "rovo" | "cli";

/** The first view: how the one Atlassian entry connects. */
function MethodChoice(props: {
  readonly hostName: string;
  /** Each answers why when it could not, else null. */
  readonly onRovoServer: () => Promise<string | null>;
  readonly onAtlassianCli: () => Promise<string | null>;
  readonly onDone: () => void;
}) {
  const [method, setMethod] = useState<ConnectionMethod>("rovo");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const proceed = async () => {
    setIsBusy(true);
    setError(null);
    const failure = await (method === "rovo" ? props.onRovoServer() : props.onAtlassianCli()).catch(
      (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
    );
    setIsBusy(false);
    setError(failure);
    // The Rovo MCP server is in the profile now. The CLI server shows its setup in this sheet.
    if (failure === null && method === "rovo") props.onDone();
  };
  return (
    <>
      <View className="gap-1">
        <AppText accessibilityRole="header" className="text-xl font-t3-bold text-foreground">
          How to connect
        </AppText>
        <AppText className="text-sm text-foreground-muted">Jira, Confluence, Bitbucket, and more</AppText>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Connection method">
        <ListSection>
          <ListChoiceRow
            label="Rovo MCP server"
            description={`Atlassian hosts it. The sign-in returns to a callback on ${props.hostName}.`}
            selected={method === "rovo"}
            disabled={isBusy}
            onPress={() => setMethod("rovo")}
          />
          <ListChoiceRow
            label="Atlassian CLI"
            description={`Solus installs and runs Atlassian's CLI on ${props.hostName}. You sign in with a code. No callback.`}
            selected={method === "cli"}
            separated
            disabled={isBusy}
            onPress={() => setMethod("cli")}
          />
        </ListSection>
      </View>
      {error ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
      <Button
        label="Continue"
        accessibilityLabel={
          method === "rovo" ? "Continue with the Rovo MCP server" : "Continue with the Atlassian CLI"
        }
        tone="primary"
        fullWidth
        loading={isBusy}
        onPress={() => void proceed()}
      />
    </>
  );
}

/** The server with a complete setup: its facts, the Rovo commands switch, and the sign-out. */
function ConnectedServer(props: {
  readonly cli: AtlassianCli;
  readonly setup: AtlassianCliSetup;
  readonly hostName: string;
}) {
  const { cli, setup } = props;
  /** The switch as the person set it, until the host answers. */
  const [rovoCommands, setRovoCommands] = useState<boolean | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isChangingSite, setIsChangingSite] = useState(false);
  const [isSavingSite, setIsSavingSite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (setup.install.state !== "done" || setup.signIn.state !== "done" || setup.site.state !== "done") {
    return null;
  }
  const site = setup.site;
  if (isChangingSite) {
    return (
      <>
        <AppText accessibilityRole="header" className="text-xl font-t3-bold text-foreground">
          Change site
        </AppText>
        <SiteList
          sites={site.sites}
          currentCloudId={site.site.cloudId}
          actionLabel="Save"
          isBusy={isSavingSite}
          onChoose={(cloudId) => {
            setIsSavingSite(true);
            setError(null);
            void cli.send({ action: "choose-site", cloudId }).then((failure) => {
              setIsSavingSite(false);
              setError(failure);
              if (failure === null) setIsChangingSite(false);
            });
          }}
        />
        {error ? (
          <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
            {error}
          </AppText>
        ) : null}
        <Button
          label="Cancel"
          accessibilityLabel="Keep the current site"
          fullWidth
          disabled={isSavingSite}
          onPress={() => {
            setError(null);
            setIsChangingSite(false);
          }}
        />
      </>
    );
  }
  const facts = [
    { label: "Account", value: setup.signIn.account },
    { label: "Site", value: siteHost(setup.site.site) },
    { label: "Sign-in", value: setup.signIn.method === "oauth" ? "OAuth" : "API token" },
    { label: "CLI", value: atlassianCliVersionText(setup.install, props.hostName) },
  ];
  const signOut = () =>
    Dialog.confirm({
      title: "Sign out of Atlassian?",
      message: `Agents on ${props.hostName} can no longer use the Atlassian CLI server until you sign in again.`,
      confirmText: "Sign out",
      destructive: true,
      onConfirm: () => {
        setIsSigningOut(true);
        setError(null);
        void cli.signOut().then((failure) => {
          setIsSigningOut(false);
          setError(failure);
        });
      },
    });
  return (
    <>
      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1 gap-px">
          <AppText accessibilityRole="header" className="text-xl font-t3-bold text-foreground">
            Atlassian
          </AppText>
          <AppText className="text-sm text-foreground-muted">Atlassian CLI</AppText>
        </View>
        <View className="flex-row items-center gap-1.5">
          <View className="size-2 rounded-full bg-adaptive-emerald-600-400" />
          <AppText className="text-sm text-adaptive-emerald-600-400">Connected</AppText>
        </View>
      </View>
      <ListSection>
        {facts.map((fact) => (
          <View key={fact.label} accessible accessibilityLabel={`${fact.label}, ${fact.value}`}>
            <ListRowLayout label={fact.label} description={fact.value} />
          </View>
        ))}
      </ListSection>
      {site.sites.length > 1 ? (
        <Button
          label="Change site"
          accessibilityLabel="Change the Atlassian site that agents use"
          fullWidth
          disabled={isSigningOut}
          onPress={() => {
            setError(null);
            setIsChangingSite(true);
          }}
        />
      ) : null}
      <ListSection>
        <ListToggleRow
          label="Rovo commands"
          description="Cross-product context. Uses Rovo credits."
          value={rovoCommands ?? setup.rovoCommands}
          disabled={rovoCommands !== null || isSigningOut}
          onValueChange={(enabled) => {
            setRovoCommands(enabled);
            setError(null);
            void cli.send({ action: "rovo-commands", enabled }).then((failure) => {
              setRovoCommands(null);
              setError(failure);
            });
          }}
        />
      </ListSection>
      {error ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
      <Button
        label="Sign out"
        accessibilityLabel="Sign out of Atlassian"
        tone="danger"
        fullWidth
        loading={isSigningOut}
        onPress={signOut}
      />
    </>
  );
}

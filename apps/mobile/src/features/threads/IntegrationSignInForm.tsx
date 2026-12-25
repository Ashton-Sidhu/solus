import type { Integration } from "@solus/contracts/integration-types";
import { basicCredentials, basicUsernameError } from "@solus/contracts/integrations/basic-credentials";
import { IntegrationSignIn } from "@solus/contracts/integrations/integration-sign-in";
import { INTEGRATION_OAUTH_LOOPBACK_URL } from "@solus/contracts/integrations/oauth-callback";
import { useListened } from "@solus-mobile/app/app-context";
import type { IntegrationFlow } from "@solus-mobile/features/integrations/integration-sign-ins";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { solus } from "../../runtime";
import { CopyTextButton } from "./CopyTextButton";

function Failure({ message }: { readonly message: string | null }) {
  return message ? <AppText selectable accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">{message}</AppText> : null;
}

function Field({ label, value, onChange, editable, secret = true, onSubmit }: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly editable: boolean;
  readonly secret?: boolean;
  readonly onSubmit: () => void;
}) {
  return (
    <View className="gap-1.5">
      <AppText className="text-sm text-foreground-muted">{label}</AppText>
      <SecretTextInput
        accessibilityLabel={label}
        placeholder=""
        secret={secret}
        value={value}
        onChangeText={onChange}
        editable={editable}
        onSubmitEditing={onSubmit}
      />
    </View>
  );
}

export function IntegrationSignInForm({ hostId, integration, status, ready }: {
  readonly hostId: string;
  readonly integration: Integration;
  readonly status: string | null;
  readonly ready: boolean;
}) {
  const gt = useGT();
  const { integrationSignIns } = solus;
  const flow = useListened(integrationSignIns.changes, () => integrationSignIns.flowOf(hostId, integration.id));
  if (!flow || flow.kind === "failed" || flow.kind === "starting") {
    return (
      <View className="gap-3">
        <Failure message={flow?.kind === "failed" ? flow.message : status} />
        <Button
          label={gt("Connect")}
          accessibilityLabel={gt("Connect {name}", { name: integration.name })}
          tone="contrast"
          fullWidth
          loading={flow?.kind === "starting"}
          disabled={!ready}
          onPress={() => void integrationSignIns.connect(hostId, integration)}
        />
      </View>
    );
  }
  return (
    <View className="gap-3">
      {flow.kind === "waiting" ? <BrowserSignIn hostId={hostId} integration={integration} flow={flow} ready={ready} /> : null}
      {flow.kind === "token" ? <KeyForm hostId={hostId} integration={integration} flow={flow} ready={ready} /> : null}
      {flow.kind === "values" ? <ValuesForm hostId={hostId} integration={integration} flow={flow} ready={ready} /> : null}
      <Failure message={flow.error} />
      <Button label={gt("Cancel")} tone="text" fullWidth onPress={() => integrationSignIns.cancel(hostId, integration.id)} />
    </View>
  );
}

type FlowProps<Kind extends IntegrationFlow["kind"]> = {
  readonly hostId: string;
  readonly integration: Integration;
  readonly flow: Extract<IntegrationFlow, { kind: Kind }>;
  readonly ready: boolean;
};

function BrowserSignIn({ hostId, integration, flow, ready }: FlowProps<"waiting">) {
  const gt = useGT();
  const [address, setAddress] = useState("");
  const submit = () => void solus.integrationSignIns.submit(hostId, integration, address);
  async function open() {
    if (!(await tryOpenWebLink(flow.url, "provider-auth"))) Dialog.alert(gt("Could not open the sign-in page"));
  }
  return (
    <>
      <AppText className="text-sm text-foreground-muted">
        {flow.busy
          ? gt("Finishing sign-in…")
          : flow.hostFlowId
            ? gt("Sign in on the page that opens in your browser, then come back here.")
            : gt("Sign in on the page that opens in your browser, then come back here. Solus Cloud keeps the connection for every host.")}
      </AppText>
      <Button label={gt("Open sign-in page")} tone="contrast" fullWidth disabled={flow.busy} onPress={() => void open()} />
      {flow.input === "redirect-url" ? (
        <>
          <Field
            label={gt("Paste the address of the last page")}
            secret={false}
            value={address}
            onChange={setAddress}
            editable={ready && !flow.busy}
            onSubmit={submit}
          />
          <Button label={gt("Submit")} fullWidth loading={flow.busy} disabled={!ready || !address.trim()} onPress={submit} />
        </>
      ) : null}
    </>
  );
}

function KeyForm({ hostId, integration, flow, ready }: FlowProps<"token">) {
  const gt = useGT();
  const usesPassword = new IntegrationSignIn(integration).takesUsernameAndPassword;
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const editable = ready && !flow.busy;
  const submit = () => {
    const usernameProblem = usesPassword ? basicUsernameError(username) : null;
    setProblem(usernameProblem);
    if (usernameProblem) return;
    void solus.integrationSignIns.submit(hostId, integration, usesPassword ? basicCredentials(username, secret) : secret);
  };
  return (
    <>
      {usesPassword ? (
        <Field label={gt("User name")} secret={false} value={username} onChange={setUsername} editable={editable} onSubmit={submit} />
      ) : null}
      <Field label={usesPassword ? gt("Password") : gt("API key")} value={secret} onChange={setSecret} editable={editable} onSubmit={submit} />
      <Failure message={problem} />
      <Button
        label={gt("Submit")}
        tone="contrast"
        fullWidth
        loading={flow.busy}
        disabled={!ready || (!usesPassword && !secret.trim())}
        onPress={submit}
      />
    </>
  );
}

function ValuesForm({ hostId, integration, flow, ready }: FlowProps<"values">) {
  const gt = useGT();
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const submit = () =>
    void solus.integrationSignIns.submitValues(hostId, integration.id, flow.names.map((name) => ({ name, value: values[name] ?? "" })));
  return (
    <>
      {flow.names.map((name) => (
        <Field
          key={name}
          label={name}
          value={values[name] ?? ""}
          onChange={(value) => setValues((held) => ({ ...held, [name]: value }))}
          editable={ready && !flow.busy}
          onSubmit={submit}
        />
      ))}
      <AppText className="text-sm text-foreground-muted">
        {gt("The values stay on this host for you alone. Agents never see them, and Solus never shows them again.")}
      </AppText>
      <Button label={gt("Save values")} tone="contrast" fullWidth loading={flow.busy} disabled={!ready} onPress={submit} />
    </>
  );
}

export function OAuthClientForm({ hostId, integration, ready }: {
  readonly hostId: string;
  readonly integration: Integration;
  readonly ready: boolean;
}) {
  const gt = useGT();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    const id = clientId.trim();
    if (!id || saving) return;
    setSaving(true);
    setError(await solus.integrationSignIns.saveOAuthClient(hostId, integration.id, clientSecret ? { clientId: id, clientSecret } : { clientId: id }));
    setSaving(false);
  }
  const editable = ready && !saving;
  return (
    <View className="gap-3">
      <AppText className="text-sm text-foreground-muted">
        {gt("{name} does not register Solus by itself. Create an OAuth app there with this redirect URL, then enter its client ID.", { name: integration.name })}
      </AppText>
      <View className="flex-row items-center gap-2">
        <AppText selectable accessibilityLabel={gt("Redirect URL")} className="min-w-0 flex-1 text-sm">{INTEGRATION_OAUTH_LOOPBACK_URL}</AppText>
        <CopyTextButton accessibilityLabel={gt("Copy the redirect URL")} text={INTEGRATION_OAUTH_LOOPBACK_URL} />
      </View>
      <Field label={gt("Client ID")} secret={false} value={clientId} onChange={setClientId} editable={editable} onSubmit={() => void save()} />
      <Field label={gt("Client secret (optional)")} value={clientSecret} onChange={setClientSecret} editable={editable} onSubmit={() => void save()} />
      <Failure message={error} />
      <Button label={gt("Save")} tone="contrast" fullWidth loading={saving} disabled={!ready || !clientId.trim()} onPress={() => void save()} />
    </View>
  );
}

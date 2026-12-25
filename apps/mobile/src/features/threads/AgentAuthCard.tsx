import { useListened } from "@solus-mobile/app/app-context";
import type { AgentAuthFlow, AgentAuthView } from "@solus-mobile/features/conversation/agent-auth-flow";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { solus } from "../../runtime";
import { t3DriverFor } from "../usage/UsageSettingsViews";
import { useHostConnectionView } from "./session-screen-answers";

type OpenView = Exclude<AgentAuthView, { step: "closed" }>;

export function AgentAuthCard({ store }: { store: ConversationStore }) {
  const { auth, mayDrive } = store.controller;
  const view = useListened(auth.changes, auth.snapshot);
  if (view.step === "closed" || !mayDrive) return null;
  return <SignIn store={store} view={view} />;
}

function SignIn({ store, view }: {
  store: ConversationStore;
  view: OpenView;
}) {
  const gt = useGT();
  const { auth, hostId, run } = store.controller;
  const host = useHostConnectionView(hostId);
  const mayUse = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.use"));
  const ready = host.phase === "connected" && mayUse;
  const busy = view.step === "waiting" && view.busy;
  const provider = view.step === "refused" || view.step === "finished" ? view.provider : undefined;
  return (
    <ScrollView
      className="mx-3 mb-2 max-h-72 grow-0 rounded-[20px] border border-border bg-screen"
      contentContainerClassName="gap-3 p-4"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      <View className="flex-row items-center gap-2">
        {provider ? <ProviderIcon provider={t3DriverFor(provider)} size={20} /> : null}
        <AppText accessibilityLiveRegion="polite" className="flex-1 font-t3-bold text-base">{cardTitle(view, gt)}</AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view.step === "waiting" || view.step === "starting" ? gt("Cancel") : gt("Dismiss")}
          hitSlop={10}
          disabled={busy}
          onPress={() => void auth.cancel()}
          className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
        >
          <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </View>
      <AppText selectable className={view.step === "finished" && !view.ok ? "text-sm text-danger-foreground" : "text-sm text-foreground-muted"}>
        {instructions(view, host.label, gt)}
      </AppText>
      {provider && (
        <Button
          label={view.step === "refused" ? gt("Sign in") : gt("Try again")}
          tone="contrast"
          fullWidth
          disabled={!ready}
          onPress={() => void auth.run({ kind: "login", provider }, run.workingDirectory)}
        />
      )}
      {view.step === "waiting" && (
        <Verification flow={auth} view={view} disabled={!ready || busy} />
      )}
      {view.step === "finished" && view.url && <OpenSignInPage url={view.url} />}
    </ScrollView>
  );
}

function cardTitle(view: OpenView, gt: ReturnType<typeof useGT>) {
  switch (view.step) {
    case "refused":
      return gt("Sign in to {agent} again", { agent: view.label });
    case "waiting":
      return gt("Sign in to {agent}", { agent: view.label });
    case "starting":
      return view.title;
    case "finished":
      if (view.url) return view.title;
      return view.ok ? gt("Signed in") : gt("Sign-in failed");
  }
}

function instructions(view: OpenView, host: string, gt: ReturnType<typeof useGT>) {
  switch (view.step) {
    case "refused":
      return gt("Sign in here, then retry your message on {host}.", { host });
    case "starting":
      return gt("Starting sign-in on {host}…", { host });
    case "finished":
      return view.message;
    case "waiting":
      if (view.submitted) return gt("Finishing sign-in on {host}…", { host });
      if (view.userCode) return gt("Enter this code on the sign-in page.");
      return gt("Continue in your browser.");
  }
}

function OpenSignInPage({ url }: { url: string }) {
  const gt = useGT();
  async function open() {
    if (!(await tryOpenWebLink(url, "provider-auth"))) Alert.alert(gt("Could not open the sign-in page"));
  }
  return <Button label={gt("Open sign-in page")} fullWidth onPress={() => void open()} />;
}

function Verification({ flow, view, disabled }: {
  flow: AgentAuthFlow;
  view: Extract<AgentAuthView, { step: "waiting" }>;
  disabled: boolean;
}) {
  return (
    <>
      {view.userCode && (
        <AppText selectable className="font-t3-bold text-lg tracking-widest">{view.userCode}</AppText>
      )}
      {!view.submitted && <OpenSignInPage url={view.url} />}
      {view.input && !view.submitted && (
        <SignInInput key={view.url} flow={flow} input={view.input} disabled={disabled} />
      )}
      {view.error && <AppText selectable className="text-sm text-danger-foreground">{view.error}</AppText>}
    </>
  );
}

function SignInInput({ flow, input, disabled }: {
  flow: AgentAuthFlow;
  input: "code" | "redirect-url";
  disabled: boolean;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const prompt = input === "code" ? gt("Paste the sign-in code") : gt("Paste the address of the last page");
  return (
    <>
      <AppTextInput
        accessibilityLabel={prompt}
        placeholder={prompt}
        autoCapitalize="none"
        autoCorrect={false}
        value={value}
        onChangeText={setValue}
        editable={!disabled}
      />
      <Button
        label={gt("Continue")}
        disabled={disabled || !value.trim()}
        tone="contrast"
        fullWidth
        onPress={() => void flow.submit(value)}
      />
    </>
  );
}

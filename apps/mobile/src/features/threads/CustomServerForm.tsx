import type { Integration } from "@solus/contracts/integration-types";
import { readServerSource } from "@solus/contracts/integrations/server-source";
import type { SetupHandoff } from "@solus/contracts/integrations/setup-handoff";
import type { AddServerResult, CustomServerConnectRequest } from "@solus-mobile/features/integrations/connect-requests";
import { urlHost } from "@solus-mobile/features/settings/integrations";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";

export function CustomServerForm({ hostId, sessionId, request, installed, ready, onHandoff }: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly request: CustomServerConnectRequest;
  readonly installed: readonly Integration[] | undefined;
  readonly ready: boolean;
  readonly onHandoff: (handoff: SetupHandoff) => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(request.url ?? "");
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<Extract<AddServerResult, { ok: false }> | null>(null);
  const source = readServerSource(text);
  const error = source.kind === "invalid" ? source.reason : failure?.message;
  async function add() {
    if (source.kind !== "url" || adding) return;
    setAdding(true);
    setFailure(null);
    const { url } = source;
    const name = request.name ?? source.name ?? urlHost(url);
    const result = await solus.connectRequests.addServer(hostId, sessionId, name, source, installed?.find((server) => server.url === url));
    setAdding(false);
    if (!result.ok) setFailure(result);
  }
  const handoff = failure?.handoff;
  return (
    <View className="gap-3">
      <AppTextInput
        accessibilityLabel={gt("URL or config")}
        placeholder={gt("URL or config")}
        className="max-h-32"
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        value={text}
        onChangeText={(value) => {
          setText(value);
          setFailure(null);
        }}
        editable={ready && !adding}
      />
      {error ? <AppText selectable accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">{error}</AppText> : null}
      {source.kind === "command" ? (
        <AppText className="text-sm text-foreground-muted">
          {gt("A command runs as code on this host. Add it in Settings in Solus on desktop or the web.")}
        </AppText>
      ) : null}
      <Button label={gt("Add")} tone="contrast" fullWidth loading={adding} disabled={!ready || source.kind !== "url"} onPress={() => void add()} />
      {handoff ? <Button label={gt("Set up with an agent")} fullWidth disabled={!ready} onPress={() => onHandoff(handoff)} /> : null}
    </View>
  );
}

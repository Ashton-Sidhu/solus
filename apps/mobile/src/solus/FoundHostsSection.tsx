import { View } from "react-native";
import type { FoundHostAnswer } from "@solus/contracts/settings";
import { useListened } from "@solus-mobile/app/app-context";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { cn } from "../lib/cn";
import { solus } from "./runtime";

function answer(installationId: string, value: FoundHostAnswer) {
  solus.personal.set({
    foundHostAnswers: { ...solus.personal.current().foundHostAnswers, [installationId]: value },
  });
}

export function FoundHostsSection() {
  const isSignedIn = useListened(solus.account.changes, () => solus.account.isSignedIn);
  const found = useListened(solus.registry.changes, solus.registry.foundHosts);
  if (!isSignedIn || found.length === 0) return null;
  const unasked = found.filter((host) => host.answer === "unasked");
  const notNow = found.filter((host) => host.answer === "not-now");
  return (
    <View className="mb-5 gap-5">
      {unasked.length > 0 ? (
        <SettingsSection title="Available hosts">
          {unasked.map((host, index) => (
            <View
              key={host.installationId}
              className={cn("gap-2 px-4 py-3", index > 0 && "border-t border-border-subtle")}
            >
              <AppText className="text-foreground">{host.label} is available. Connect it?</AppText>
              <View className="flex-row gap-2">
                <Button
                  label="Not now"
                  tone="secondary"
                  size="compact"
                  onPress={() => answer(host.installationId, "not-now")}
                />
                <Button
                  label="Connect"
                  tone="primary"
                  size="compact"
                  onPress={() => answer(host.installationId, "connect")}
                />
              </View>
            </View>
          ))}
        </SettingsSection>
      ) : null}
      {notNow.length > 0 ? (
        <SettingsSection title="Not connected">
          {notNow.map((host) => (
            <SettingsRow
              key={host.installationId}
              icon="desktopcomputer"
              label={host.label}
              value="Connect"
              onPress={() => answer(host.installationId, "connect")}
            />
          ))}
        </SettingsSection>
      ) : null}
    </View>
  );
}

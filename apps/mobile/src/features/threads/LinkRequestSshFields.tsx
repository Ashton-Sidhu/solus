import { withSshUser } from "@solus/client-core/add-machine-candidates";
import type { AddMachineAsk } from "@solus/contracts/add-machine";
import type { AddMachineStep } from "@solus-mobile/features/conversation/lib/add-machine-card";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IdentityFileField } from "../../solus/IdentityFileField";
import { solus } from "../../solus/runtime";
import { AddMachineNotice } from "./AddMachineNotice";
import type { AddMachineFlow } from "./LinkRequestCard";

/** The typed SSH key, filled first from the agent's ask. */
export function useSshFields(ask: AddMachineAsk) {
  const [identityFile, setIdentityFile] = useState(ask.identityFile ?? "");
  // SSH refused a key that other users can read: Fix permissions, then the same add again.
  const [keyFix, setKeyFix] = useState<string | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);
  return {
    identityFile,
    setIdentityFile: (value: string) => {
      setIdentityFile(value);
      setIdentityError(null);
      setKeyFix(null);
    },
    keyFix,
    setKeyFix,
    identityError,
    setIdentityError,
  };
}

/**
 * The SSH details that Add opens on an SSH row: the user, a password, and an
 * identity file, with a notice of what to leave empty, or why the last add stopped.
 */
export function SshDetails(props: {
  readonly flow: AddMachineFlow;
  readonly step: Extract<AddMachineStep, { kind: "ssh" }>;
  readonly disabled: boolean;
}) {
  const { flow } = props;
  const { ssh } = flow;
  const hostLabel = solus.registry.host(flow.sessionHostId)?.label ?? "the session's host";
  const destination = withSshUser(props.step.sshTarget, "");
  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text className="px-1 font-sans text-xs text-foreground-muted">User</Text>
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            <TextInput
              accessibilityLabel={`SSH user on ${destination}`}
              value={flow.sshUser}
              onChangeText={flow.setSshUser}
              editable={!props.disabled}
              autoFocus
              autoCorrect={false}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
            />
          </View>
          <Text className="max-w-[45%] font-sans text-sm text-foreground-muted" numberOfLines={1}>
            @{destination}
          </Text>
        </View>
      </View>
      <View className="gap-1">
        <Text className="px-1 font-sans text-xs text-foreground-muted">Password (optional)</Text>
        <TextInput
          accessibilityLabel={`SSH password for ${destination}`}
          placeholder="Not needed with a key"
          value={flow.password}
          onChangeText={flow.setPassword}
          editable={!props.disabled}
          secureTextEntry
          autoCorrect={false}
          autoCapitalize="none"
          autoComplete="off"
          textContentType="none"
          spellCheck={false}
        />
      </View>
      <IdentityFileField
        hostId={flow.sessionHostId}
        hostLabel={hostLabel}
        value={ssh.identityFile}
        onChangeText={ssh.setIdentityFile}
        error={ssh.identityError}
        disabled={props.disabled}
      />
      {ssh.keyFix ? (
        <KeyPermissionsFix message={ssh.keyFix} disabled={props.disabled} onFix={flow.fixKeyAndAdd} />
      ) : flow.needsAuth !== null ? (
        <>
          <AddMachineNotice kind="warning" text={flow.needsAuth} />
          <AddMachineNotice kind="note" text="The password goes to the session's host once and is not saved." />
        </>
      ) : flow.error !== null ? (
        <AddMachineNotice kind="error" text={flow.error} />
      ) : (
        <AddMachineNotice
          kind="info"
          text={`Leave password and identity file empty if ${hostLabel} already has SSH access: its keys, ~/.ssh/config, or known_hosts.`}
        />
      )}
    </View>
  );
}

/** SSH refused a key that other users can read. Fix permissions lets only its owner read it, then adds again. */
export function KeyPermissionsFix(props: {
  readonly message: string;
  readonly disabled: boolean;
  readonly onFix: () => void;
}) {
  return (
    <View className="gap-2">
      <AddMachineNotice kind="warning" text={props.message} />
      <Button
        label="Fix permissions"
        tone="secondary"
        disabled={props.disabled}
        onPress={props.onFix}
        fullWidth
      />
    </View>
  );
}

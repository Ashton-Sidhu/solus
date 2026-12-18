import { PASTED_SECRET_NAME, duplicatePastedSecretNames } from "@solus/contracts/pasted-secrets";
import { useListened } from "@solus-mobile/app/app-context";
import { pastedKeys } from "@solus-mobile/features/composer/pasted-keys";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";

const KEY_ICON = { ios: "key", android: "lock" } as const;

function maskedKey(value: string): string {
  return `${value.slice(0, Math.min(8, Math.floor(value.length / 4)))}${"•".repeat(8)}${value.slice(-4)}`;
}

export function PastedKeysRow(props: {
  readonly ownerKey: string;
  readonly onSecure: () => void;
  readonly onPasteAsText: (keyId: number) => void;
}) {
  const gt = useGT();
  const keys = useListened(pastedKeys.changes, () => pastedKeys.keysFor(props.ownerKey));
  const isSecuring = useListened(pastedKeys.changes, () => pastedKeys.isSecuring(props.ownerKey));
  const duplicates = useMemo(() => duplicatePastedSecretNames(keys.map((key) => key.name)), [keys]);
  const [openKeyId, setOpenKeyId] = useState<number | null>(null);
  const [isValueShown, setIsValueShown] = useState(false);
  const openKey = keys.find((key) => key.id === openKeyId) ?? null;
  if (keys.length === 0) return null;

  const rename = (keyId: number, name: string) =>
    Dialog.prompt({
      title: gt("Rename key"),
      message: gt("Use letters, digits, and underscores. Do not start with a digit."),
      initialValue: name,
      confirmText: gt("Rename"),
      onConfirm: (next) => {
        if (PASTED_SECRET_NAME.test(next.trim())) pastedKeys.rename(props.ownerKey, keyId, next.trim());
        else Dialog.alert(gt("This name cannot be used"), gt("Use letters, digits, and underscores. Do not start with a digit."));
      },
    });

  return (
    <View className="gap-2 px-3 pb-2" accessibilityLabel={gt("Pasted keys")}>
      <View className="flex-row flex-wrap items-center gap-1.5">
        {keys.map((key) => (
          <Chip
            key={key.id}
            size="small"
            icon={KEY_ICON}
            label={key.name}
            selected={key.id === openKeyId}
            accessibilityLabel={
              duplicates.has(key.name)
                ? gt("Review pasted key {name}. The name is used twice.", { name: key.name })
                : gt("Review pasted key {name}", { name: key.name })
            }
            onPress={() => {
              setIsValueShown(false);
              setOpenKeyId(key.id === openKeyId ? null : key.id);
            }}
          />
        ))}
      </View>
      {openKey ? (
        <View className="gap-2 rounded-2xl bg-subtle p-3">
          <AppText selectable={isValueShown} className="font-mono text-xs text-foreground">
            {isValueShown ? openKey.value : maskedKey(openKey.value)}
          </AppText>
          {duplicates.has(openKey.name) ? (
            <AppText className="text-xs text-danger">{gt("Another pasted key has this name. Rename one of them.")}</AppText>
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            <Button size="compact" tone="text" label={isValueShown ? gt("Hide") : gt("Show")} onPress={() => setIsValueShown(!isValueShown)} />
            <Button size="compact" tone="text" label={gt("Rename")} onPress={() => rename(openKey.id, openKey.name)} />
            <Button size="compact" tone="text" label={gt("Remove")} onPress={() => pastedKeys.remove(props.ownerKey, openKey.id)} />
            <Button
              size="compact"
              tone="text"
              label={gt("Paste as is")}
              onPress={() =>
                Dialog.confirm({
                  title: gt("Put the key in the message?"),
                  message: gt("The full key goes into the draft, the transcript, and the agent's context."),
                  confirmText: gt("Paste as is"),
                  destructive: true,
                  onConfirm: () => props.onPasteAsText(openKey.id),
                })
              }
            />
          </View>
        </View>
      ) : null}
      <AppText className="text-xs text-foreground-muted">
        {gt("Secure saves each key in a private file on the host. The message gets its name and file path.")}
      </AppText>
      <Button
        size="compact"
        tone="primary"
        label={keys.length === 1 ? gt("Secure key") : gt("Secure all")}
        loading={isSecuring}
        disabled={duplicates.size > 0}
        onPress={props.onSecure}
      />
    </View>
  );
}

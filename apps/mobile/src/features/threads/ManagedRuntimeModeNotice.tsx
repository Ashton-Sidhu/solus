import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { PERMISSION_MODE_TEXT } from "@solus-mobile/features/conversation/lib/run-settings";
import { loweredPermissionMode } from "@solus-mobile/features/policy/lib/policy-view";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

const selectModeDenial = (meta: ConversationMeta) =>
  meta.runOptions.policy.modeDenial(meta.run.permissionMode)?.message ?? null;
const selectLoweredMode = (meta: ConversationMeta) =>
  loweredPermissionMode(meta.runOptions.policy, meta.run.permissionMode);

export function ManagedRuntimeModeNotice({ store }: { readonly store: ConversationStore }) {
  const gt = useGT();
  const denial = useConversationMeta(store, selectModeDenial);
  const target = useConversationMeta(store, selectLoweredMode);
  if (denial === null) return null;
  return (
    <View className="gap-2 px-4 pb-3">
      <AppText textRole="footnote" className="text-foreground-muted">
        {gt("{denial} Switch this thread's mode to continue.", { denial })}
      </AppText>
      {target === null || !store.controller.mayDrive ? null : (
        <Button
          label={gt("Switch to {mode}", { mode: PERMISSION_MODE_TEXT[target].label })}
          onPress={() => store.controller.updateRun({ permissionMode: target })}
        />
      )}
    </View>
  );
}

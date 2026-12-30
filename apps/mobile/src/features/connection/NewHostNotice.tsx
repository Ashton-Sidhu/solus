import { useListened } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Toast } from "../../components/ui/Toast";
import { solus } from "../../runtime";

/** Says that a new host has the settings of another one. */
export function NewHostNotice() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const notice = useListened(solus.newHostSettings.changes, solus.newHostSettings.notice);
  if (!notice) return null;
  const names = { host: notice.hostName, source: notice.fromName };
  return (
    <View
      className="absolute inset-x-4 z-[100]"
      style={{ bottom: Math.max(insets.bottom, 12) }}
      pointerEvents="box-none"
    >
      <Toast
        message={
          notice.error
            ? gt("Could not copy settings to {host}", names)
            : gt("{host} added with settings from {source}", names)
        }
        description={
          notice.error ??
          (notice.signIn
            ? gt("{provider} needs a sign-in there.", { provider: notice.signIn })
            : undefined)
        }
        tone={notice.error ? "danger" : "success"}
        dismissMode="swipe"
        onDismiss={() => solus.newHostSettings.dismiss()}
      />
    </View>
  );
}

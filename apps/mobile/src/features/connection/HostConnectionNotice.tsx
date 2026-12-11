import { useNavigation } from "@react-navigation/native";
import { HOST_READINESS_ACTION_LABELS } from "@solus/client-core/host-readiness";
import { useListened } from "@solus-mobile/app/app-context";
import {
  hostConnectionNotice,
  type HostConnectionNotice as HostConnectionNoticeContent,
  type HostNoticeResource,
} from "@solus-mobile/features/hosts/lib/host-connection-notice";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";

export function HostConnectionNotice(props: {
  readonly hostId: string;
  readonly resource: HostNoticeResource;
  readonly onRetry?: () => void;
}) {
  const { hostId } = props;
  const navigation = useNavigation();
  const state = useListened(solus.connections.changes, () => solus.connections.readiness(hostId));
  const label = useListened(
    solus.connections.changes,
    () => solus.connections.nameOf(hostId) ?? "This machine",
  );
  const notice = hostConnectionNotice(state, label, props.resource);
  if (notice === null) return null;
  return (
    <HostConnectionNoticeView
      notice={notice}
      onAction={() => {
        if (notice.action === "retry") {
          solus.connections.retry(hostId);
          props.onRetry?.();
        } else {
          navigation.navigate("SettingsEnvironmentDetail", {
            environmentId: hostId,
          });
        }
      }}
    />
  );
}

export function HostConnectionNoticeView(props: {
  readonly notice: HostConnectionNoticeContent;
  readonly onAction: () => void;
}) {
  const { notice } = props;
  return (
    <View className="flex-1 items-center justify-center px-8">
      <View className="max-w-[320px] items-center gap-3">
        {notice.isWaiting ? (
          <AppActivityIndicator size="small" colorClassName={"accent-icon-muted"} />
        ) : (
          <SymbolView
            name={notice.action === "retry" ? "wifi.slash" : "bolt.horizontal.circle"}
            size={24}
            tintColorClassName={"accent-icon-muted"}
            type="monochrome"
          />
        )}

        <Text className="text-center text-lg font-t3-bold text-foreground">{notice.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-muted">
          {notice.detail}
        </Text>

        {notice.action ? (
          <View className="mt-1">
            <Button
              label={HOST_READINESS_ACTION_LABELS[notice.action]}
              tone="secondary"
              onPress={props.onAction}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

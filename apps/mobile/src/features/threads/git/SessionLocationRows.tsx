import { useState } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { sameHostPath } from "@solus/contracts/host-path";
import {
  isPanelRowVisible,
  panelHiddenItems,
  sessionLocationRows,
  withPanelRowShown,
} from "@solus/client-core/project-panel";
import { sessionCheckoutDetail } from "@solus/client-core/session-checkout";
import { useListened } from "@solus-mobile/app/app-context";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { AppText as Text } from "../../../components/ui/AppText";
import { HostResourceSection } from "./HostResourceSection";
import { solus } from "../../../runtime";

export function SessionLocationRows(props: {
  hostId: string;
  sessionId: string;
  cwd: string;
  worktreePath: string | null;
  isRepository?: boolean;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const hostName = useListened(solus.connections.changes, () => solus.connections.nameOf(props.hostId));
  const stored = useListened(solus.personal.changes, () => solus.personal.current().projectPanelHiddenItems);
  const checkoutFirst = useListened(solus.personal.changes, () => solus.personal.current().projectPanelCheckoutFirst);
  const hidden = panelHiddenItems(stored);
  const savedWorktree = useListened(solus.threads.changes, () => {
    const record = solus.threads.thread(props.hostId, props.sessionId)?.record;
    return record?.isWorktree && record.cwd && sameHostPath(record.cwd, props.cwd) ? record.cwd : null;
  });
  const checkout = sessionCheckoutDetail({
    cwd: props.cwd,
    worktreePath: props.isRepository === false ? null : props.worktreePath ?? savedWorktree,
    isRepository: props.isRepository,
  });
  const checkoutLabel = checkout?.kind === "worktree" ? gt("Worktree") : gt("Folder");
  const badge = checkout && !isPanelRowVisible(hidden, "environment.checkout") ? checkoutLabel : undefined;
  const hostLabel = hostName || gt("Host unavailable");
  const details = (
    <ListSection
      title={gt("Session details")}
      trailing={
        <Button
          label={editing ? gt("Done") : gt("Edit")}
          accessibilityLabel={editing ? gt("Finish editing session details") : gt("Edit session details")}
          size="compact"
          tone="text"
          onPress={() => setEditing(!editing)}
        />
      }
    >
      {sessionLocationRows(checkoutFirst).map(({ id }, index) => {
        const isHost = id === "environment.host";
        const shown = isPanelRowVisible(hidden, id);
        if (editing) {
          const label = isHost ? gt("Host") : gt("Folder or worktree");
          return (
            <ListRowLayout
              key={id}
              label={label}
              accessory={
                <View className="flex-row items-center gap-2">
                  <IconButton
                    icon={index === 0 ? "arrow.down" : "arrow.up"}
                    accessibilityLabel={index === 0 ? gt("Move {label} down", { label }) : gt("Move {label} up", { label })}
                    onPress={() => solus.personal.set({ projectPanelCheckoutFirst: !checkoutFirst })}
                  />
                  <ThemedSwitch
                    accessibilityLabel={label}
                    value={shown}
                    onValueChange={(value) => {
                      solus.personal.set({ projectPanelHiddenItems: withPanelRowShown(hidden, id, value) });
                    }}
                  />
                </View>
              }
            />
          );
        }
        if (!shown) return null;
        if (isHost) {
          return (
            <View key={id} accessible accessibilityLabel={[gt("Host"), hostLabel, badge].filter(Boolean).join(", ")}>
              <ListRowLayout icon="server.rack" label={hostLabel} detail={badge} />
            </View>
          );
        }
        return checkout ? (
          <ListRowLayout
            key={id}
            icon={checkout.kind === "worktree" ? "arrow.branch" : "folder"}
            label={checkoutLabel}
            meta={<Text selectable textRole="footnote" className="text-foreground-muted">{checkout.path}</Text>}
          />
        ) : null;
      })}
      {editing ? (
        <ListRowLayout
          label={gt("Host resources")}
          accessory={
            <ThemedSwitch
              accessibilityLabel={gt("Host resources")}
              value={isPanelRowVisible(hidden, "resources")}
              onValueChange={(value) => {
                solus.personal.set({ projectPanelHiddenItems: withPanelRowShown(hidden, "resources", value) });
              }}
            />
          }
        />
      ) : null}
    </ListSection>
  );
  return (
    <>
      {details}
      {!editing && isPanelRowVisible(hidden, "resources") ? <HostResourceSection key={props.hostId} hostId={props.hostId} /> : null}
    </>
  );
}

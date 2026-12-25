import { Activity } from "react";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import { PaneContext } from "../../components/ui/Pane";
import { WorkspaceSlotOptionsContext } from "../../native/v5-workspace-context";
import { InspectorCloseContext, useInspectorBarSlot } from "./inspector-bar-store";
import {
  useMountedInspectorPanes,
  type InspectorContent,
  type InspectorPane,
} from "./inspector-panes";

function PaneContent(props: {
  readonly pane: InspectorPane;
  readonly resetKeys: ReadonlyArray<unknown> | undefined;
}) {
  const gt = useGT();
  const { slot } = useInspectorBarSlot();
  return (
    <WorkspaceSlotOptionsContext value={slot}>
      <RenderErrorBoundary
        resetKeys={props.resetKeys}
        renderFallback={(fallback) => (
          <RenderFailureView {...fallback} title={gt("The inspector couldn't be displayed")} />
        )}
      >
        {props.pane.render()}
      </RenderErrorBoundary>
    </WorkspaceSlotOptionsContext>
  );
}

export function InspectorPanes(props: {
  readonly content: InspectorContent | undefined;
  readonly onClose: () => void;
}) {
  const panes = useMountedInspectorPanes(props.content);
  return (
    <InspectorCloseContext value={props.onClose}>
      <PaneContext value="inspector">
        <View className="flex-1">
          {panes.map((pane) => {
            const visible = pane.key === props.content?.active;
            return (
              <View
                key={pane.key}
                accessibilityElementsHidden={!visible}
                focusable={visible}
                importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
                pointerEvents={visible ? "auto" : "none"}
                style={{
                  position: "absolute",
                  inset: 0,
                  opacity: visible ? 1 : 0,
                  zIndex: visible ? 0 : 1,
                }}
              >
                <Activity mode={visible ? "visible" : "hidden"}>
                  <PaneContent pane={pane} resetKeys={props.content?.resetKeys} />
                </Activity>
              </View>
            );
          })}
        </View>
      </PaneContext>
    </InspectorCloseContext>
  );
}

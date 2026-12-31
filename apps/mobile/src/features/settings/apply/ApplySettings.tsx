import { useIsFocused } from "@react-navigation/native";
import type { ApplyListing, ApplyPlace } from "@solus/client-core/apply-settings";
import { applyBarText, type ApplyBar } from "@solus/client-core/apply-settings-session";
import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, { FadeInDown, FadeOut, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { Toast } from "../../../components/ui/Toast";
import { MOBILE_MOTION } from "../../../lib/designTokens";
import { solus } from "../../../runtime";
import { ApplySettingsSheet } from "./ApplySettingsSheet";

export interface PageApply {
  readonly listing: ApplyListing;
  /** Without a host, the page shows the settings of the person. */
  readonly hostId?: string;
}

function usePlaceHostId(apply: PageApply): string | null {
  const homeHostId = useListened(solus.personal.changes, solus.personal.homeHostId);
  return apply.hostId ?? homeHostId;
}

const barOf = (hostId: string | null) => (hostId ? solus.applySettings.barFor({ hostId }) : null);

/** The last item of a settings page. */
export function ApplySettingsButton(props: { readonly apply: PageApply }) {
  const gt = useGT();
  const hostId = usePlaceHostId(props.apply);
  const { listing } = props.apply;
  const canApply = useListened(
    solus.applySettings.changes,
    () => hostId !== null && solus.applySettings.canApply({ hostId }, listing),
  );
  const hasBar = useListened(solus.applySettings.changes, () => barOf(hostId) !== null);
  if (hasBar) return <View className="h-20" />;
  if (!hostId || !canApply) return null;
  return (
    <Button
      label={gt("Apply to other hosts")}
      fullWidth
      onPress={() => solus.applySettings.openWindow({ hostId }, listing)}
    />
  );
}

/** The bar after a change, and the sheet that carries the change to other hosts. */
export function ApplySettingsOverlay(props: { readonly apply: PageApply }) {
  const hostId = usePlaceHostId(props.apply);
  const isFocused = useIsFocused();
  const bar = useListened(solus.applySettings.changes, () => barOf(hostId));
  const window = useListened(solus.applySettings.changes, solus.applySettings.windowView);
  useEffect(() => solus.applySettings.openPage(), []);
  if (!hostId || !isFocused) return null;
  return (
    <>
      {bar ? <ApplyBarView bar={bar} place={{ hostId }} listing={props.apply.listing} /> : null}
      {window ? <ApplySettingsSheet view={window} /> : null}
    </>
  );
}

function ApplyBarView(props: {
  readonly bar: ApplyBar;
  readonly place: ApplyPlace;
  readonly listing: ApplyListing;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { bar, place } = props;
  const isUndoing = useListened(solus.applySettings.changes, () => solus.applySettings.isUndoing);
  const text = applyBarText(bar, solus.applySettings.nameOf(place.hostId));
  const undo = () =>
    void solus.applySettings
      .undo(place)
      .catch((error) => Dialog.alert(gt("Could not undo"), errorDisplayMessage(error)));
  return (
    <Animated.View
      entering={FadeInDown.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System)}
      className="absolute inset-x-4 z-[100]"
      style={{ bottom: Math.max(insets.bottom, 12) }}
      pointerEvents="box-none"
    >
      {bar.kind === "applied" ? (
        <Toast
          message={text}
          tone={bar.failedCount > 0 ? "warning" : "success"}
          busy={isUndoing}
          action={
            bar.written.length > 0 && !isUndoing ? { label: gt("Undo"), onPress: undo } : undefined
          }
          dismissMode="swipe"
          onDismiss={() => solus.applySettings.dismiss(place)}
        />
      ) : (
        <GlassSurface className="gap-2 p-3" style={{ borderRadius: 28 }}>
          <View className="flex-row items-center gap-3 pl-2">
            <AppText
              textRole="footnote"
              accessibilityLiveRegion="polite"
              className="min-w-0 flex-1 font-t3-semibold"
            >
              {text}
            </AppText>
            <Button
              label={gt("Undo")}
              tone="text"
              size="compact"
              disabled={isUndoing}
              onPress={undo}
            />
          </View>
          <Button
            label={gt("Apply to other hosts")}
            tone="primary"
            fullWidth
            disabled={isUndoing}
            onPress={() => solus.applySettings.openWindow(place, props.listing)}
          />
        </GlassSurface>
      )}
    </Animated.View>
  );
}

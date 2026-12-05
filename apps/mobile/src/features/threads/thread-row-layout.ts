import { useAtomValue } from "@effect/atom-react";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  withoutSidebarRowItem,
} from "@t3tools/client-runtime/thread-row-layout";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom } from "../../state/preferences";

const EMPTY_LAYOUT = {};

export function useThreadRowLayout() {
  const stored = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadRowLayout ?? EMPTY_LAYOUT)
      : EMPTY_LAYOUT,
  );
  return useMemo(
    () =>
      withoutSidebarRowItem(
        resolveSidebarRowLayout(stored, MOBILE_DEFAULT_STORED_LAYOUT),
        "terminals",
      ),
    [stored],
  );
}

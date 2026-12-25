import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import type { NativeLayoutMetrics } from "../../lib/reserved-regions";
import type { TourRect } from "@solus/client-core/tour-layout";
import type { SessionListViewItem } from "../threads/session-list-view";
import type { ViewInstance } from "react-native";
import type { LegendListRef } from "@legendapp/list/react-native";

export function visibleSession(list: LegendListRef | null | undefined, start: number, end: number) {
  const state = list?.getState();
  if (!state) return;
  for (let i = Math.max(0, state.start); i <= state.end; i++) {
    const item: SessionListViewItem | undefined = state.data[i];
    if (item?.kind !== "session" || item.variant !== "card" || item.isPinned) continue;
    const element: ViewInstance | undefined = state.elementAtIndex(i);
    const row = element?.getBoundingClientRect();
    if (row?.height && row.top >= start && row.bottom <= end) return row;
  }
}

// UIKit centers the glass capsule in the dock. Compact docks reserve a trailing compose button.
function glassDock(left: number, width: number, bottom: number, compact: boolean): TourRect {
  const barWidth = compact ? width - 134 : Math.min(width - 22, 266);
  return {
    left: left + (compact ? 33 : (width - barWidth) / 2),
    top: bottom - 75,
    width: barWidth,
    height: compact ? 56 : 60,
  };
}

function settingsTab(bar: TourRect, count: number, glass = false): TourRect {
  const slot = bar.width / count;
  const width = glass ? 50 : slot;
  const height = glass ? 50 : bar.height;
  return {
    left: bar.left + bar.width - (slot + width) / 2 - (glass ? 4 : 0),
    top: bar.top + (bar.height - height) / 2,
    width,
    height,
  };
}

export function navigationTarget(input: {
  left: number;
  width: number;
  windowWidth: number;
  height: number;
  safe: NativeLayoutMetrics["safeArea"];
  headerBottom: number;
  settings: boolean;
  tabCount: number;
  sidebar?: boolean;
  barEdge?: NativeLayoutMetrics["verticalBarEdge"];
  scale: number;
  fabSize: number;
  android: boolean;
  floatingTabs: boolean;
  compactDock: boolean;
  pad: boolean;
  glass: boolean;
}): TourRect {
  const { left, width, height, safe, settings, tabCount, sidebar, barEdge } = input;
  const bottom = height - safe.bottom;
  if (input.android && sidebar && !input.floatingTabs) {
    // The rail centers its 48dp items below the header and compose button.
    const start = input.headerBottom + 60;
    const center = (start + bottom - 12) / 2;
    const groupHeight = tabCount * 52;
    const top = center - groupHeight / 2;
    return {
      left: 8, top: settings ? top + groupHeight - 52 : top,
      width: 56, height: settings ? 52 : groupHeight,
    };
  }
  if (barEdge === "left" || barEdge === "right") {
    const x = barEdge === "left" ? safe.left : input.windowWidth - safe.right - 72;
    return { left: x, top: safe.top, width: 72, height: bottom - safe.top };
  }
  if (input.floatingTabs) {
    const inset = Math.max(safe.left, FLOATING_TABS.edge);
    const bar = floatingTabsMetrics(tabCount, input.scale, input.fabSize, width - inset + FLOATING_TABS.edge, !sidebar);
    const top = bottom - FLOATING_TABS.bottom - bar.height;
    const pill = { left: left + inset, top, width: bar.pill, height: bar.height };
    return settings ? settingsTab(pill, tabCount) : pill;
  }
  if (input.glass) {
    const dockWidth = input.compactDock && input.pad ? Math.min(width, 280) : width;
    const bar = glassDock(left, dockWidth, height, input.compactDock);
    return settings ? settingsTab(bar, tabCount, true) : bar;
  }
  const barHeight = input.android ? 80 * Math.max(1, input.scale) : 52;
  const bar = { left, top: bottom - barHeight, width, height: barHeight };
  return settings ? settingsTab(bar, tabCount) : bar;
}

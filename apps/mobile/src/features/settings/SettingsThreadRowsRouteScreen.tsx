import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  SIDEBAR_ROW_ITEMS,
  findSidebarRowToken,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
  sidebarRowItemForms,
  storedSidebarRowLayout,
  withoutSidebarRowItem,
  type SidebarRowItemForm,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@solus-mobile/lib/client/threadRowLayout";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { sessionRowLayoutPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../../runtime";
import { presentSessionPullRequests } from "../threads/session-pull-requests";
import { STATE_GLYPHS } from "../threads/state-marks";
import {
  ThreadRowLines,
  ThreadRowStatus,
  threadRowItemNode,
  useThreadRowMetrics,
  type ThreadRowItemContent,
  type ThreadRowStatusValue,
} from "../threads/thread-list-v2-items";
import { THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME } from "../threads/thread-list-v2-row-appearance";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { ThreadRowLayoutLanes } from "./ThreadRowLayoutLanes";

const SAMPLE_ENVIRONMENT_ID = "thread-rows-sample";
const SAMPLE_NOW = Date.parse("2026-01-02T12:00:00Z");
const HOUR = 3_600_000;

function useSampleContent() {
  const gt = useGT();
  const m = useMessages();
  const metrics = useThreadRowMetrics();
  const [workingSince] = useState(() => new Date(Date.now() - 4 * 60_000).toISOString());
  const title = gt("Keep host selection stable after a reconnect", {
    $context: "sample thread title",
  });
  const full: ThreadRowItemContent = {
    environmentId: SAMPLE_ENVIRONMENT_ID,
    title,
    titleClassName: "text-base font-t3-medium text-foreground",
    project: {
      title: "solus",
      projectIcon: { kind: "monogram", text: "S", color: "blue" },
      workspaceRoot: null,
      faviconPath: null,
    },
    branch: "fix/host-selection",
    issues: [{ displayKey: "#41" }, { displayKey: "#42" }],
    pr: presentSessionPullRequests(
      [
        {
          sessionId: "thread-rows-sample",
          repository: "example.com/solus/solus",
          number: 18642,
          url: "https://example.com/pull/18642",
          title,
          source: "branch",
          linkedAt: SAMPLE_NOW,
          snapshot: {
            number: 18642,
            url: "https://example.com/pull/18642",
            title,
            state: "merged",
            draft: false,
            updatedAt: new Date(SAMPLE_NOW).toISOString(),
            baseRepo: { host: "example.com", owner: "solus", repo: "solus" },
          },
        },
      ],
      m,
    ),
    environmentLabel: gt("Studio Mac", { $context: "sample machine name" }),
    environmentMachine: "laptop",
    agents: {
      instance: {
        driverKind: "codex",
        displayName: "Codex",
        showBadge: false,
      },
      iconUrl: null,
      nameLabel: null,
    },
    subagents: 2,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 3 * HOUR).toISOString(), SAMPLE_NOW, m),
    metrics,
    tone: {
      text: "text-foreground-tertiary",
      icon: "accent-foreground-tertiary",
      mutedIcon: "accent-foreground-muted",
      time: "text-foreground-tertiary",
      providerSurfaceColor: undefined,
    },
  };
  const sparse: ThreadRowItemContent = {
    ...full,
    title: gt("Quick question about the sidebar", { $context: "sample thread title" }),
    branch: null,
    issues: undefined,
    pr: null,
    environmentLabel: null,
    agents: null,
    subagents: 0,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 48 * HOUR).toISOString(), SAMPLE_NOW, m),
  };
  const done: ThreadRowItemContent = {
    ...full,
    title: gt("Fix the flaky deploy check", { $context: "sample thread title" }),
    issues: undefined,
    pr: null,
    subagents: 0,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 26 * HOUR).toISOString(), SAMPLE_NOW, m),
  };
  const rows: ReadonlyArray<{
    readonly key: string;
    readonly content: ThreadRowItemContent;
    readonly status: ThreadRowStatusValue | null;
  }> = [
    {
      key: "full",
      content: full,
      status: { kind: "dot", mark: "working", goalLabel: null, startedAt: workingSince },
    },
    { key: "done", content: done, status: { kind: "glyph", glyph: STATE_GLYPHS.done } },
    { key: "sparse", content: sparse, status: null },
  ];
  return { full, rows };
}

function PictureChoice(props: {
  readonly label: string;
  readonly picture: ReactNode;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected }}
      onPress={props.onPress}
      className={cn(
        "flex-1 justify-between gap-3 rounded-[22px] border-2 bg-grouped-card p-3 active:opacity-70",
        props.selected ? "border-primary" : "border-transparent",
      )}
    >
      {props.picture}
      <View className="flex-row items-center gap-2 px-0.5">
        {props.selected ? (
          <View className="size-5 items-center justify-center rounded-full bg-primary">
            <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-foreground" />
          </View>
        ) : (
          <View className="size-5 rounded-full border-[1.5px] border-foreground-tertiary" />
        )}
        <Text
          className={cn(
            "shrink",
            props.selected
              ? "font-t3-bold text-foreground"
              : "font-t3-medium text-foreground-muted",
          )}
        >
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}

const SKETCH_ROWS = [
  { key: "full", lines: [true, true, true] },
  { key: "title-only", lines: [false, true, false] },
  { key: "no-last-line", lines: [true, true, false] },
] as const;
const SKETCH_LINES = ["project", "title", "details"] as const;
const SKETCH_LINE_WIDTHS = [40, 80, 60] as const;

function HeightSketch(props: { readonly sameHeight: boolean }) {
  return (
    <View className="gap-1 rounded-xl bg-screen p-2">
      {SKETCH_ROWS.map(({ key, lines }) => (
        <View key={key} className="gap-1 rounded-md bg-subtle px-2 py-[7px]">
          {SKETCH_LINES.map((name, line) =>
            lines[line] || props.sameHeight ? (
              <View
                key={name}
                className={cn(
                  "h-1 rounded-sm",
                  lines[line] &&
                    (line === 1 ? "bg-foreground-secondary" : "bg-foreground-tertiary"),
                )}
                style={{ width: `${SKETCH_LINE_WIDTHS[line]}%` }}
              />
            ) : null,
          )}
        </View>
      ))}
    </View>
  );
}

export function SettingsThreadRowsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const stored = useDevicePreference(solus.devicePreferences, sessionRowLayoutPreference);
  const sample = useSampleContent();
  const [dragging, setDragging] = useState(false);
  const [formKey, setFormKey] = useState<string | null>(null);
  const layout = resolveSidebarRowLayout(stored ?? {}, MOBILE_DEFAULT_STORED_LAYOUT);
  const rowLayout = withoutSidebarRowItem(layout, "terminals");
  const edit = (change: (current: SidebarRowLayout) => SidebarRowLayout) => {
    solus.devicePreferences.set(
      sessionRowLayoutPreference,
      storedSidebarRowLayout(
        change(
          resolveSidebarRowLayout(
            solus.devicePreferences.get(sessionRowLayoutPreference) ?? {},
            MOBILE_DEFAULT_STORED_LAYOUT,
          ),
        ),
        MOBILE_DEFAULT_STORED_LAYOUT,
      ),
    );
  };
  const sameHeight = layout.keepLines.length > 0;
  const formItem = formKey ? findSidebarRowToken(layout, formKey) : null;
  const formToken = formItem?.token;
  const setSameHeight = (value: boolean) =>
    edit((current) =>
      setSidebarRowLineKept(setSidebarRowLineKept(current, "middle", value), "bottom", value),
    );

  return (
    <SettingsScreen title={gt("Session rows")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        scrollEnabled={!dragging}
      >
        <SettingsSection
          title={gt("Preview", { $context: "sample of how thread rows look" })}
          trailing={
            <Text textRole="footnote" className="px-2 text-foreground-tertiary">
              {gt("Sample sessions")}
            </Text>
          }
        >
          <View pointerEvents="none">
            {sample.rows.map(({ key, content, status }, index) => (
              <View
                key={key}
                className={cn(
                  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                <ThreadRowLines
                  content={content}
                  layout={rowLayout}
                  status={
                    status ? (
                      <ThreadRowStatus
                        environmentId={content.environmentId}
                        selected={false}
                        value={status}
                      />
                    ) : undefined
                  }
                />
              </View>
            ))}
          </View>
        </SettingsSection>
        <SettingsSection
          title={gt("Layout", { $context: "arrangement of items in a thread row" })}
          trailing={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Add spacer")}
              onPress={() =>
                edit(
                  (current) =>
                    insertSidebarRowSpacer(current, "bottom", Number.POSITIVE_INFINITY).layout,
                )
              }
              className="-my-4 flex-row items-center gap-1 px-2 py-4 active:opacity-60"
            >
              <SymbolView name="plus" size={14} tintColorClassName="accent-primary-text" />
              <Text className="font-t3-medium text-primary-text">
                {gt("Spacer", { $context: "flexible empty space in a layout" })}
              </Text>
            </Pressable>
          }
          footer={gt(
            "Touch and hold an item to drag it to another line, or to Hidden to hide it. Tap the title, Branch or Environment to change how it shows.",
          )}
        >
          <ThreadRowLayoutLanes
            layout={layout}
            edit={edit}
            sample={sample.full}
            onDragActiveChange={setDragging}
            onChooseForm={(token) => setFormKey(token.key)}
          />
        </SettingsSection>
        <View className="gap-2">
          <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
            {gt("Row height")}
          </Text>
          <View className="flex-row gap-2.5">
            <PictureChoice
              label={gt("Fit each session")}
              picture={<HeightSketch sameHeight={false} />}
              selected={!sameHeight}
              onPress={() => setSameHeight(false)}
            />
            <PictureChoice
              label={gt("Same height", { $context: "every thread row has the same height" })}
              picture={<HeightSketch sameHeight />}
              selected={sameHeight}
              onPress={() => setSameHeight(true)}
            />
          </View>
        </View>
        <View className="rounded-full bg-grouped-card">
          <Button
            label={gt("Reset to default")}
            tone="text"
            fullWidth
            disabled={isDefaultSidebarRowLayout(layout, MOBILE_DEFAULT_STORED_LAYOUT)}
            onPress={() => {
              solus.devicePreferences.set(sessionRowLayoutPreference, {});
            }}
          />
        </View>
      </ScreenScrollView>
      {formToken?.form ? (
        <ItemFormSheet
          token={formToken}
          form={formToken.form}
          content={sample.full}
          onChoose={(form) =>
            edit((current) => setSidebarRowTokenForm(current, formToken.key, form))
          }
          onHide={
            formItem?.line === "hidden" || formToken.id === "title"
              ? null
              : () => {
                  edit((current) =>
                    moveSidebarRowToken(current, formToken.key, "hidden", Number.POSITIVE_INFINITY),
                  );
                  setFormKey(null);
                }
          }
          onClose={() => setFormKey(null)}
        />
      ) : null}
    </SettingsScreen>
  );
}

const FORM_ORDER: ReadonlyArray<SidebarRowItemForm> = ["compact", "wide", "truncate", "wrap"];

function ItemFormSheet(props: {
  readonly token: SidebarRowToken;
  readonly form: SidebarRowItemForm;
  readonly content: ThreadRowItemContent;
  readonly onChoose: (form: SidebarRowItemForm) => void;
  readonly onHide: (() => void) | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const forms = FORM_ORDER.filter((form) => sidebarRowItemForms(props.token.id).includes(form));
  const formLabel = (form: SidebarRowItemForm) => {
    switch (form) {
      case "compact":
        return gt("Icon only");
      case "wide":
        return gt("Icon and name");
      case "truncate":
        return gt("One line", { $context: "thread title stays on one line" });
      case "wrap":
        return gt("Wrap to two lines", { $context: "thread title may wrap" });
    }
  };
  const name = m(
    SIDEBAR_ROW_ITEMS.find((item) => item.id === props.token.id)?.label ??
      SIDEBAR_ROW_ITEMS[0].label,
  );
  return (
    <Sheet title={gt("Show {item} as", { item: name })} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <View className="flex-row gap-2.5">
          {forms.map((form) => (
            <PictureChoice
              key={form}
              label={formLabel(form)}
              picture={
                <View className="h-16 items-center justify-center overflow-hidden rounded-xl bg-screen px-3">
                  <View
                    className={cn(
                      "max-w-full flex-row items-center",
                      props.token.id === "title" && "w-full",
                    )}
                  >
                    {props.token.id === "title" ? (
                      <View className="flex-1">
                        {threadRowItemNode({ ...props.token, form }, props.content)}
                      </View>
                    ) : (
                      threadRowItemNode({ ...props.token, form }, props.content)
                    )}
                  </View>
                </View>
              }
              selected={props.form === form}
              onPress={() => props.onChoose(form)}
            />
          ))}
        </View>
        {props.onHide ? (
          <View className="rounded-full bg-grouped-card">
            <Button
              label={gt("Hide {item}", { item: name })}
              tone="text"
              fullWidth
              onPress={props.onHide}
            />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

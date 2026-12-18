import { useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { createV5StackNavigator as createNativeStackNavigator } from "../../native/createV5StackNavigator";
import { useSheetStackOptions } from "../layout/nested-stacks";
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { type NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useReducedMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { HostApi } from "@solus/client-core/host-api";
import {
  CLAUDE_AUTO_RESTRICTION_TEXT,
  type ClaudeAutoModeTarget,
} from "@solus/contracts/claude-auto-mode";
import type { AgentId, PermissionMode, ReasoningEffort } from "@solus/contracts/types";
import type { ModelChoice } from "@solus-mobile/features/conversation/lib/model-catalog";
import {
  effortLabel,
  PERMISSION_MODE_TEXT,
} from "@solus-mobile/features/conversation/lib/run-settings";

import { READABLE_WIDTH_STYLE, ROW_MIN_HEIGHT } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar, type AppBarSearch } from "../../components/ui/AppBar";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { useReduceMotionEnabled } from "../../lib/appState";
import { t3DriverFor } from "../usage/UsageSettingsViews";
import { useHostSettingsRead } from "../settings/use-host-settings-read";
import { ModelRow, ChoiceRow } from "./ThreadSettingsRows";
import {
  canCommitPendingModel,
  catalogItems,
  isAppliedChoice,
  pendingModelAfterPress,
  shownPermissionMode,
  withAutoDenied,
  type CatalogItem,
  type PendingModel,
  type PermissionModeChoice,
  type PickerModelGroup,
  type PickerRunOptions,
  type PickerSelection,
} from "./thread-settings-sheet-state";

const THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  data: false,
  size: true,
} as const;
const THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION = LinearTransition.duration(180);
const THREAD_SETTINGS_CATALOG_ENTER_TRANSITION = FadeIn.duration(140);
const THREAD_SETTINGS_CATALOG_EXIT_TRANSITION = FadeOut.duration(120);
const THREAD_SETTINGS_OPTIONS_LAYOUT_TRANSITION = LinearTransition.duration(180);
const THREAD_SETTINGS_OPTION_ENTER_TRANSITION = FadeIn.duration(140);
const THREAD_SETTINGS_OPTION_EXIT_TRANSITION = FadeOut.duration(100);

function ProviderHeader(props: {
  readonly provider: AgentId;
  readonly label: string;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly modelCount: number;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const content = (
    <>
      <ProviderIcon provider={t3DriverFor(props.provider)} size={15} />
      <Text className="text-sm font-t3-medium text-foreground-muted">{props.label}</Text>
      {props.collapsible ? (
        <>
          <View className="flex-1" />
          {props.collapsed ? (
            <Text className="text-2xs font-t3-medium text-foreground-muted">
              {props.modelCount}
            </Text>
          ) : null}
          <SymbolView
            name={props.collapsed ? "chevron.down" : "chevron.up"}
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </>
      ) : null}
    </>
  );

  if (props.collapsible) {
    return (
      <Pressable
        accessibilityLabel={gt(
          "{provider}, {count, plural, one {{count} model} other {{count} models}}",
          {
            provider: props.label,
            count: props.modelCount,
          },
        )}
        accessibilityRole="button"
        accessibilityState={{ expanded: !props.collapsed }}
        className="mx-4 mt-1 flex-row items-center gap-2 rounded-xl px-1 pt-2 active:opacity-60"
        style={{ minHeight: ROW_MIN_HEIGHT.control }}
        onPress={props.onToggle}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View accessibilityRole="header" className="mx-4 min-h-9 flex-row items-center gap-2 px-1 pt-1">
      {content}
    </View>
  );
}

function DisclosureRow(props: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onPress: () => void;
  readonly isLast?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-2 bg-grouped-card px-4 py-2 active:bg-subtle",
        !props.isLast && "border-b border-border-subtle",
      )}
      style={{ minHeight: ROW_MIN_HEIGHT.item }}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
      <View className="flex-1" />
      {props.value ? (
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          {props.value}
        </Text>
      ) : null}
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

function SwitchRow(props: {
  readonly label: string;
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly isLast?: boolean;
}) {
  return (
    <View
      className={cn(
        "min-h-11 flex-row items-center justify-between bg-grouped-card px-4 py-1",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        onValueChange={props.onValueChange}
        value={props.value}
      />
    </View>
  );
}

type ThreadSettingsSubmenuPage = { readonly kind: "effort" } | { readonly kind: "permission" };

export type ModelPickerCatalog = {
  readonly emptyMessage?: string | undefined;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly canFavorite: (choice: ModelChoice) => boolean;
  readonly setFavorite: (choice: ModelChoice, favorite: boolean) => Promise<void>;
  readonly setHidden: (choice: ModelChoice, hidden: boolean) => Promise<void>;
  readonly refresh: (force: boolean) => Promise<void>;
};

export type ThreadSettingsPickerProps = {
  readonly hostId: string;
  readonly catalog: ModelPickerCatalog;
  readonly groups: ReadonlyArray<PickerModelGroup>;
  readonly selected: PickerSelection;
  readonly permissionMode: PermissionMode;
  readonly permissionChoices: (provider: AgentId) => ReadonlyArray<PermissionModeChoice>;
  readonly claudeAutoModeTarget?: ClaudeAutoModeTarget | undefined;
  readonly onSelectModel: (choice: ModelChoice, options: PickerRunOptions) => void;
  readonly onUpdateOptions: (options: Partial<PickerRunOptions>) => void;
  readonly onUpdatePermissionMode: (mode: PermissionMode) => boolean;
  readonly onClose: () => void;
};

export type ExistingThreadSettingsRouteParams = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly draftKey: string;
};

type ThreadSettingsSessionValue = {
  readonly hostId: string;
  readonly groups: ReadonlyArray<PickerModelGroup>;
  readonly catalog: ModelPickerCatalog;
  readonly toggleFavorite: (choice: ModelChoice) => void;
  readonly toggleHidden: (choice: ModelChoice) => void;
  readonly pendingHiddenKeys: ReadonlySet<string>;
  readonly manageHidden: boolean;
  readonly setManageHidden: (value: boolean) => void;
  readonly permissionMode: PermissionMode;
  readonly permissionChoices: ReadonlyArray<PermissionModeChoice>;
  readonly onUpdatePermissionMode: (mode: PermissionMode) => boolean;
  readonly displayedChoice: ModelChoice | null;
  readonly displayedOptions: PickerRunOptions;
  readonly expansionOverrides: ReadonlySet<string>;
  readonly hasLegacyModels: boolean;
  readonly pendingModel: PendingModel | null;
  readonly favoritesOnly: boolean;
  readonly providerFilter: AgentId | null;
  readonly searchQuery: string;
  readonly showLegacy: boolean;
  readonly applyOptions: (options: Partial<PickerRunOptions>) => void;
  readonly commitPendingModel: () => boolean;
  readonly isApplied: (choice: ModelChoice) => boolean;
  readonly isDisplayed: (choice: ModelChoice) => boolean;
  readonly pressModel: (choice: ModelChoice) => void;
  readonly setFavoritesOnly: (favoritesOnly: boolean) => void;
  readonly setProviderFilter: (provider: AgentId | null) => void;
  readonly setSearchQuery: (query: string) => void;
  readonly setShowLegacy: (showLegacy: boolean) => void;
  readonly toggleProvider: (provider: string) => void;
};

const ThreadSettingsSessionContext = createContext<ThreadSettingsSessionValue | null>(null);

function ThreadSettingsSessionProvider(
  props: ThreadSettingsPickerProps & { readonly children: ReactNode },
) {
  const gt = useGT();
  const [manageHidden, setManageHidden] = useState(false);
  const [pendingHiddenKeys, setPendingHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [showLegacy, setShowLegacy] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [providerFilter, setProviderFilter] = useState<AgentId | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expansionOverrides, setExpansionOverrides] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pendingModel, setPendingModel] = useState<PendingModel | null>(null);
  const savingPreference = useRef(false);

  const groups = manageHidden
    ? props.groups
    : props.groups.map((group) => ({
        ...group,
        models: group.models.filter((model) => !model.isHidden),
      }));

  const savePreference = async (choice: ModelChoice, save: () => Promise<void>) => {
    if (savingPreference.current) return;
    savingPreference.current = true;
    setPendingHiddenKeys(new Set([choice.key]));
    void Haptics.selectionAsync();
    try {
      await save();
    } catch (error) {
      Dialog.alert(
        gt("Could not save model preference"),
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      savingPreference.current = false;
      setPendingHiddenKeys(new Set());
    }
  };
  const toggleFavorite = (choice: ModelChoice) => {
    if (!props.catalog.canFavorite(choice)) return;
    void savePreference(choice, () =>
      props.catalog.setFavorite(choice, !props.catalog.favoriteKeys.has(choice.key)),
    );
  };
  const toggleHidden = (choice: ModelChoice) => {
    void savePreference(choice, () => props.catalog.setHidden(choice, !choice.isHidden));
  };

  const isApplied = (choice: ModelChoice) => isAppliedChoice(choice, props.selected);
  const isDisplayed = (choice: ModelChoice) =>
    pendingModel ? choice.key === pendingModel.choice.key : isApplied(choice);
  const displayedChoice =
    pendingModel?.choice ??
    props.groups.flatMap((group) => group.models).find((choice) => isApplied(choice)) ??
    null;
  const displayedOptions = pendingModel?.options ?? props.selected;
  const displayedProvider = displayedChoice?.provider ?? props.selected.provider;

  const autoTarget = props.claudeAutoModeTarget;
  const readAutoRestriction = useCallback(
    (api: HostApi) =>
      api.claudeAutoModeRestriction({
        ...(autoTarget?.cwd ? { cwd: autoTarget.cwd } : {}),
        ...(autoTarget?.sessionId ? { sessionId: autoTarget.sessionId } : {}),
      }),
    [autoTarget?.cwd, autoTarget?.sessionId],
  );
  const autoRestriction = useHostSettingsRead(
    props.hostId,
    readAutoRestriction,
    undefined,
    autoTarget !== undefined && displayedProvider === "claude-code",
  ).data;
  const permissionChoices = withAutoDenied(
    props.permissionChoices(displayedProvider),
    displayedProvider === "claude-code" && autoRestriction
      ? CLAUDE_AUTO_RESTRICTION_TEXT[autoRestriction]
      : null,
  );

  const commitPendingModel = () => {
    if (!pendingModel) return true;
    if (!canCommitPendingModel(pendingModel.choice, groups)) {
      Dialog.alert(
        gt("Model unavailable"),
        gt("Set up this provider on web or desktop, or select another model."),
      );
      return false;
    }
    void Haptics.selectionAsync();
    props.onSelectModel(pendingModel.choice, pendingModel.options);
    return true;
  };

  const applyOptions = (options: Partial<PickerRunOptions>) => {
    if (pendingModel) {
      setPendingModel({ ...pendingModel, options: { ...pendingModel.options, ...options } });
    } else {
      props.onUpdateOptions(options);
    }
  };

  const toggleProvider = (provider: string) => {
    setExpansionOverrides((current) => {
      const next = new Set(current);
      if (!next.delete(provider)) next.add(provider);
      return next;
    });
  };

  const pressModel = (choice: ModelChoice) => {
    void Haptics.selectionAsync();
    setPendingModel((current) =>
      pendingModelAfterPress({ current, pressed: choice, pressedIsApplied: isApplied(choice) }),
    );
  };

  const value = {
    hostId: props.hostId,
    groups,
    catalog: props.catalog,
    manageHidden,
    setManageHidden,
    toggleHidden,
    toggleFavorite,
    pendingHiddenKeys,
    permissionMode: shownPermissionMode(props.permissionMode, permissionChoices),
    permissionChoices,
    onUpdatePermissionMode: props.onUpdatePermissionMode,
    displayedChoice,
    displayedOptions,
    expansionOverrides,
    hasLegacyModels: props.groups.some((group) => group.models.some((model) => model.isLegacy)),
    pendingModel,
    favoritesOnly,
    providerFilter,
    searchQuery,
    showLegacy,
    applyOptions,
    commitPendingModel,
    isApplied,
    isDisplayed,
    pressModel,
    setFavoritesOnly,
    setProviderFilter,
    setSearchQuery,
    setShowLegacy,
    toggleProvider,
  } satisfies ThreadSettingsSessionValue;

  return (
    <ThreadSettingsSessionContext.Provider value={value}>
      {props.children}
    </ThreadSettingsSessionContext.Provider>
  );
}

function useThreadSettingsSession() {
  const value = use(ThreadSettingsSessionContext);
  if (!value) {
    throw new Error("useThreadSettingsSession must be used inside ThreadSettingsSessionProvider.");
  }
  return value;
}

type ThreadSettingsListItem =
  | CatalogItem
  | { readonly kind: "empty"; readonly key: "empty" }
  | { readonly kind: "options"; readonly key: "options" };

function ThreadSettingsModelListRow(props: {
  readonly choice: ModelChoice;
  readonly isFirst: boolean;
  readonly isLast: boolean;
}) {
  const session = useThreadSettingsSession();
  return (
    <ModelRow
      isFirst={props.isFirst}
      isLast={props.isLast}
      onPress={() => session.pressModel(props.choice)}
      isFavorite={session.catalog.favoriteKeys.has(props.choice.key)}
      favoritesLoaded={session.catalog.canFavorite(props.choice)}
      onToggleFavorite={() => session.toggleFavorite(props.choice)}
      onToggleHidden={
        session.manageHidden && props.choice.canHide
          ? () => session.toggleHidden(props.choice)
          : undefined
      }
      hiddenUpdatePending={session.pendingHiddenKeys.has(props.choice.key)}
      option={props.choice}
      selected={session.isDisplayed(props.choice)}
    />
  );
}

function ThreadSettingsOptionsItem(props: {
  readonly animationsReady: boolean;
  readonly bottomInset: number;
  readonly onOpenSubmenu: (submenu: ThreadSettingsSubmenuPage) => void;
}) {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const session = useThreadSettingsSession();
  const choice = session.displayedChoice;
  const optionTransitions = {
    entering: props.animationsReady ? THREAD_SETTINGS_OPTION_ENTER_TRANSITION : undefined,
    exiting: props.animationsReady ? THREAD_SETTINGS_OPTION_EXIT_TRANSITION : undefined,
    layout: THREAD_SETTINGS_OPTIONS_LAYOUT_TRANSITION,
  };

  return (
    <View style={{ paddingBottom: insets.bottom + props.bottomInset + 12 }}>
      <Text className="px-5 pb-2 pt-2 text-sm font-t3-medium text-foreground-muted">
        {gt("Options", { $context: "section heading for model run options" })}
      </Text>
      <Animated.View
        className="mx-4 overflow-hidden rounded-2xl bg-grouped-card"
        layout={THREAD_SETTINGS_OPTIONS_LAYOUT_TRANSITION}
      >
        {choice && choice.efforts.length > 0 ? (
          <Animated.View key="effort" {...optionTransitions}>
            <DisclosureRow
              label={gt("Reasoning", { $context: "model reasoning effort setting" })}
              value={effortLabel(session.displayedOptions.reasoningEffort)}
              onPress={() => props.onOpenSubmenu({ kind: "effort" })}
            />
          </Animated.View>
        ) : null}
        {choice?.supportsFastMode ? (
          <Animated.View key="fastMode" {...optionTransitions}>
            <SwitchRow
              label={gt("Fast Mode")}
              value={session.displayedOptions.fastMode}
              onValueChange={(fastMode) => session.applyOptions({ fastMode })}
            />
          </Animated.View>
        ) : null}
        {session.permissionChoices.length > 0 ? (
          <Animated.View layout={THREAD_SETTINGS_OPTIONS_LAYOUT_TRANSITION}>
            <DisclosureRow
              isLast
              label={gt("Permissions", { $context: "agent permission mode setting" })}
              value={PERMISSION_MODE_TEXT[session.permissionMode].label}
              onPress={() => props.onOpenSubmenu({ kind: "permission" })}
            />
          </Animated.View>
        ) : null}
      </Animated.View>

      <Text className="px-5 pb-2 pt-7 text-sm font-t3-medium text-foreground-muted">
        {gt("Catalog", { $context: "section heading for the model catalog" })}
      </Text>
      <View className="mx-4 overflow-hidden rounded-2xl bg-grouped-card">
        <SwitchRow
          label={gt("Manage hidden models")}
          value={session.manageHidden}
          onValueChange={session.setManageHidden}
          isLast
        />
      </View>
    </View>
  );
}

function ThreadSettingsMainContent(props: {
  readonly bottomInset: number;
  readonly onOpenSubmenu: (submenu: ThreadSettingsSubmenuPage) => void;
}) {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const checkModelCatalog = useEffectEvent(() => {
    void session.catalog.refresh(false).catch(() => {});
  });
  useEffect(() => {
    checkModelCatalog();
  }, []);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshCatalog = () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    void session.catalog
      .refresh(true)
      .catch((error) => {
        Dialog.alert(
          gt("Could not refresh models"),
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => setIsRefreshing(false));
  };
  const [listLoaded, setListLoaded] = useState(false);
  const reducedMotion = useReducedMotion();
  const reduceMotionEnabled = useReduceMotionEnabled();
  const animationsReady = listLoaded && !reducedMotion && !reduceMotionEnabled;
  const items = catalogItems({
    groups: session.groups,
    providerFilter: session.providerFilter,
    query: session.searchQuery,
    favoriteKeys: session.catalog.favoriteKeys,
    favoritesOnly: session.favoritesOnly,
    showLegacy: session.manageHidden || session.showLegacy,
    expansionOverrides: session.expansionOverrides,
    isApplied: session.isApplied,
    isDisplayed: session.isDisplayed,
  });
  const hasActiveCatalogFilter =
    session.favoritesOnly ||
    session.providerFilter !== null ||
    session.searchQuery.trim().length > 0;
  const listItems: ReadonlyArray<ThreadSettingsListItem> = [
    ...(items.length === 0 ? [{ kind: "empty", key: "empty" } as const] : items),
    { kind: "options", key: "options" },
  ];
  const renderItem = (itemProps: LegendListRenderItemProps<ThreadSettingsListItem>) => {
    const item = itemProps.item;
    let content: ReactNode;

    if (item.kind === "provider") {
      content = (
        <ProviderHeader
          provider={item.provider}
          label={item.label}
          collapsible={item.collapsible}
          collapsed={item.collapsed}
          modelCount={item.modelCount}
          onToggle={() => session.toggleProvider(item.provider)}
        />
      );
    } else if (item.kind === "model") {
      content = (
        <ThreadSettingsModelListRow
          isFirst={item.isFirst}
          isLast={item.isLast}
          choice={item.choice}
        />
      );
    } else if (item.kind === "notice") {
      const action = item.action;
      content = action ? (
        <View className="mx-8 mt-2 flex-row items-center gap-3">
          <Text className="shrink text-xs text-foreground-muted">{item.text}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={action.onPress}
            className="min-h-[44px] justify-center active:opacity-70"
          >
            <Text className="text-sm font-t3-medium text-primary">{action.label}</Text>
          </Pressable>
        </View>
      ) : (
        <Text className="mx-8 mt-2 text-xs text-foreground-muted">{item.text}</Text>
      );
    } else if (item.kind === "empty") {
      content = (
        <View className="items-center px-8 py-14">
          <Text className="text-center text-sm text-foreground-muted">
            {session.favoritesOnly &&
            session.providerFilter === null &&
            session.searchQuery.trim().length === 0
              ? gt("No favorite models")
              : hasActiveCatalogFilter
                ? gt("No matching models")
                : (session.catalog.emptyMessage ?? gt("No available models"))}
          </Text>
        </View>
      );
    } else {
      content = (
        <ThreadSettingsOptionsItem
          animationsReady={animationsReady}
          bottomInset={props.bottomInset}
          onOpenSubmenu={props.onOpenSubmenu}
        />
      );
    }

    return (
      <Animated.View
        key={item.key}
        entering={animationsReady ? THREAD_SETTINGS_CATALOG_ENTER_TRANSITION : undefined}
        exiting={animationsReady ? THREAD_SETTINGS_CATALOG_EXIT_TRANSITION : undefined}
      >
        {content}
      </Animated.View>
    );
  };

  return (
    <AnimatedLegendList
      alwaysBounceVertical
      automaticallyAdjustsScrollIndicatorInsets
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{ paddingTop: 4 }}
      contentInsetAdjustmentBehavior="automatic"
      data={listItems}
      estimatedItemSize={ROW_MIN_HEIGHT.item}
      extraData={animationsReady}
      getItemType={(item) => item.kind}
      itemLayoutAnimation={THREAD_SETTINGS_CATALOG_LAYOUT_TRANSITION}
      keyExtractor={(item) => item.key}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION}
      recycleItems
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refreshCatalog} />}
      onLoad={() => setListLoaded(true)}
      renderItem={renderItem}
      showsVerticalScrollIndicator={false}
    />
  );
}

function ThreadSettingsChoiceContent(props: {
  readonly submenu: ThreadSettingsSubmenuPage;
  readonly onSelected: () => void;
}) {
  const insets = useSafeAreaInsets();
  const session = useThreadSettingsSession();
  const rows =
    props.submenu.kind === "permission"
      ? session.permissionChoices.map((choice) => ({
          id: choice.mode,
          label: PERMISSION_MODE_TEXT[choice.mode].label,
          description: choice.disabledReason ?? PERMISSION_MODE_TEXT[choice.mode].description,
          disabled: choice.disabledReason !== undefined,
          selected: choice.mode === session.permissionMode,
          onPress: () => {
            void Haptics.selectionAsync();
            if (session.onUpdatePermissionMode(choice.mode)) props.onSelected();
          },
        }))
      : (session.displayedChoice?.efforts ?? []).map((effort: ReasoningEffort) => ({
          id: effort,
          label: effortLabel(effort),
          description: undefined,
          disabled: false,
          selected: effort === session.displayedOptions.reasoningEffort,
          onPress: () => {
            void Haptics.selectionAsync();
            session.applyOptions({ reasoningEffort: effort });
            props.onSelected();
          },
        }));

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingBottom: insets.bottom + 12,
        paddingHorizontal: 16,
        paddingTop: 16,
      }}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
    >
      <View className="overflow-hidden rounded-2xl bg-grouped-card">
        {rows.map((row, index) => (
          <ChoiceRow
            key={row.id}
            description={row.description}
            isLast={index === rows.length - 1}
            label={row.label}
            selected={row.selected}
            disabled={row.disabled}
            onPress={row.onPress}
          />
        ))}
      </View>
    </ScrollView>
  );
}

type ThreadSettingsPickerStackParams = {
  ThreadSettingsModels: undefined;
  ThreadSettingsChoice: ThreadSettingsSubmenuPage & { readonly title: string };
};

const ThreadSettingsPickerStack = createNativeStackNavigator<ThreadSettingsPickerStackParams>();
const ThreadSettingsCloseContext = createContext<(() => void) | null>(null);

function useThreadSettingsClose() {
  const value = use(ThreadSettingsCloseContext);
  if (!value) {
    throw new Error("useThreadSettingsClose must be used inside ThreadSettingsPickerNavigator.");
  }
  return value;
}

function ThreadSettingsModelsScreen() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const close = useThreadSettingsClose();
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const hasCustomCatalogFilter =
    session.favoritesOnly || session.providerFilter !== null || session.showLegacy;
  const commitAndClose = useEffectEvent(() => {
    if (!session.commitPendingModel()) return;
    close();
  });
  const search: AppBarSearch = {
    value: session.searchQuery,
    onChangeText: session.setSearchQuery,
    placeholder: gt("Find a model"),
    clearAccessibilityLabel: gt("Clear model search"),
    mode: "inline",
    compactToolbar: true,
  };
  const searchToolbarInset = useSearchToolbarInset(search);
  const providerFilters = [
    { id: "all-providers", title: gt("All providers"), value: null },
    ...session.groups.map((group) => ({
      id: `provider:${group.provider}`,
      title: group.label,
      value: group.provider,
    })),
  ];

  return (
    <>
      <AppBar
        title={session.permissionChoices.length ? gt("Session settings") : gt("Default model")}
        onClose={close}
        closeAccessibilityLabel={gt("Cancel session settings")}
        search={search}
        menus={[
          {
            title: gt("Model filters"),
            icon: hasCustomCatalogFilter
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease",
            items: [
              {
                id: "favorites-only",
                title: gt("Favorites only"),
                selected: session.favoritesOnly,
                onPress: () => session.setFavoritesOnly(!session.favoritesOnly),
              },
              {
                id: "provider",
                title: gt("Provider"),
                items: providerFilters.map((filter) => ({
                  id: filter.id,
                  title: filter.title,
                  selected: session.providerFilter === filter.value,
                  onPress: () => session.setProviderFilter(filter.value),
                })),
              },
              ...(session.hasLegacyModels
                ? [
                    {
                      id: "show-legacy",
                      title: gt("Show legacy models"),
                      selected: session.showLegacy,
                      onPress: () => session.setShowLegacy(!session.showLegacy),
                    },
                  ]
                : []),
            ],
          },
        ]}
        optionsVersion={[
          session.favoritesOnly,
          session.providerFilter,
          session.groups.map((group) => group.provider),
          session.showLegacy,
          session.hasLegacyModels,
        ]}
        confirm={{
          label: session.pendingModel
            ? gt("Save", { $context: "verb, button" })
            : gt("Done", { $context: "button that closes the sheet" }),
          onPress: commitAndClose,
        }}
        hideBottomBorder
      />
      <ScreenContent>
        <ThreadSettingsMainContent
          bottomInset={searchToolbarInset}
          onOpenSubmenu={(submenu) => {
            const title =
              submenu.kind === "permission"
                ? gt("Permissions", { $context: "agent permission mode setting" })
                : gt("Reasoning", { $context: "model reasoning effort setting" });
            navigation.navigate("ThreadSettingsChoice", { ...submenu, title });
          }}
        />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsChoiceScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const route = useRoute<RouteProp<ThreadSettingsPickerStackParams, "ThreadSettingsChoice">>();

  return (
    <>
      <AppBar title={route.params.title} onBack={() => navigation.goBack()} hideBottomBorder />
      <ScreenContent>
        <ThreadSettingsChoiceContent
          submenu={route.params}
          onSelected={() => navigation.goBack()}
        />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsPickerNavigator(props: { readonly onClose: () => void }) {
  const screenOptions = useSheetStackOptions();
  const gt = useGT();

  return (
    <ThreadSettingsCloseContext.Provider value={props.onClose}>
      <ThreadSettingsPickerStack.Navigator
        initialRouteName="ThreadSettingsModels"
        screenOptions={screenOptions}
      >
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsModels"
          component={ThreadSettingsModelsScreen}
          options={{ headerBackVisible: false, title: gt("Session settings") }}
        />
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsChoice"
          component={ThreadSettingsChoiceScreen}
          options={({ route }) => ({ title: route.params.title })}
        />
      </ThreadSettingsPickerStack.Navigator>
    </ThreadSettingsCloseContext.Provider>
  );
}

export function ThreadSettingsPickerScreen(props: ThreadSettingsPickerProps) {
  return (
    <ThreadSettingsSessionProvider {...props}>
      <ThreadSettingsPickerNavigator onClose={props.onClose} />
    </ThreadSettingsSessionProvider>
  );
}

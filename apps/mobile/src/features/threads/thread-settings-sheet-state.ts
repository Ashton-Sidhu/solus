import type { AgentId, PermissionMode, ReasoningEffort } from "@solus/contracts/types";
import type { ModelChoice, ModelChoiceGroup } from "@solus-mobile/features/conversation/lib/model-catalog";

export type PickerModelGroup = ModelChoiceGroup & {
  readonly statusNotice?: string | undefined;
  readonly noticeAction?: { readonly label: string; readonly onPress: () => void } | undefined;
};

export type PickerRunOptions = {
  readonly reasoningEffort: ReasoningEffort;
  readonly fastMode: boolean;
};

export type PickerSelection = PickerRunOptions & {
  readonly provider: AgentId;
  readonly model: string | null;
};

export type PendingModel = {
  readonly choice: ModelChoice;
  readonly options: PickerRunOptions;
};

export type PermissionModeChoice = {
  readonly mode: PermissionMode;
  readonly disabledReason?: string | undefined;
};

const PRIMARY_PROVIDERS: ReadonlySet<AgentId> = new Set(["claude-code", "codex", "antigravity"]);

export function isAppliedChoice(choice: ModelChoice, selected: PickerSelection): boolean {
  return (
    choice.provider === selected.provider &&
    (selected.model ? choice.model === selected.model : choice.isDefault)
  );
}

export function favoritesFirst(
  models: ReadonlyArray<ModelChoice>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelChoice> {
  const favorites: ModelChoice[] = [];
  const others: ModelChoice[] = [];
  for (const model of models) {
    (favoriteKeys.has(model.key) ? favorites : others).push(model);
  }
  return [...favorites, ...others];
}

export function modelMatchesCatalogQuery(model: ModelChoice, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  if (wanted.length === 0) return true;
  return [model.label, model.model, model.providerLabel].some((value) =>
    value.toLocaleLowerCase().includes(wanted),
  );
}

export function visibleCatalogModels(input: {
  readonly models: ReadonlyArray<ModelChoice>;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly isDisplayed: (model: ModelChoice) => boolean;
}): ReadonlyArray<ModelChoice> {
  const catalogModels =
    input.showLegacy || input.favoritesOnly || input.query.trim().length > 0
      ? input.models
      : input.models.filter(
          (model) =>
            !model.isLegacy || input.isDisplayed(model) || input.favoriteKeys.has(model.key),
        );
  return favoritesFirst(
    catalogModels.filter(
      (model) =>
        (!input.favoritesOnly || input.favoriteKeys.has(model.key)) &&
        modelMatchesCatalogQuery(model, input.query),
    ),
    input.favoriteKeys,
  );
}

export function pendingModelAfterPress(input: {
  readonly current: PendingModel | null;
  readonly pressed: ModelChoice;
  readonly pressedIsApplied: boolean;
}): PendingModel | null {
  if (input.pressedIsApplied) return null;
  if (input.current?.choice.key === input.pressed.key) return input.current;
  return {
    choice: input.pressed,
    options: {
      reasoningEffort: input.pressed.rememberedEffort,
      fastMode: input.pressed.rememberedFastMode,
    },
  };
}

export function canCommitPendingModel(
  pending: ModelChoice,
  groups: ReadonlyArray<ModelChoiceGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some((model) => model.key === pending.key && !model.isHidden),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
  readonly isNarrowed: boolean;
}): boolean {
  if (input.isNarrowed) return false;
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

export type CatalogItem =
  | {
      readonly kind: "provider";
      readonly key: string;
      readonly provider: AgentId;
      readonly label: string;
      readonly collapsible: boolean;
      readonly collapsed: boolean;
      readonly modelCount: number;
    }
  | {
      readonly kind: "model";
      readonly key: string;
      readonly choice: ModelChoice;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | {
      readonly kind: "notice";
      readonly key: string;
      readonly text: string;
      readonly action?: PickerModelGroup["noticeAction"];
    };

export function catalogItems(input: {
  readonly groups: ReadonlyArray<PickerModelGroup>;
  readonly providerFilter: AgentId | null;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly expansionOverrides: ReadonlySet<string>;
  readonly isApplied: (model: ModelChoice) => boolean;
  readonly isDisplayed: (model: ModelChoice) => boolean;
}): ReadonlyArray<CatalogItem> {
  const isNarrowed =
    input.favoritesOnly || input.providerFilter !== null || input.query.trim().length > 0;
  return input.groups.flatMap((group): CatalogItem[] => {
    if (input.providerFilter !== null && group.provider !== input.providerFilter) return [];
    const visible = visibleCatalogModels({
      models: group.models,
      query: input.query,
      favoriteKeys: input.favoriteKeys,
      favoritesOnly: input.favoritesOnly,
      showLegacy: input.showLegacy,
      isDisplayed: input.isDisplayed,
    });
    const notice =
      !input.favoritesOnly && input.query.trim() === "" ? group.statusNotice : undefined;
    if (visible.length === 0 && !notice) return [];
    const collapsed = providerSectionIsCollapsed({
      defaultExpanded:
        PRIMARY_PROVIDERS.has(group.provider) ||
        group.models.some(input.isApplied) ||
        visible.length === 0,
      hasExpansionOverride: input.expansionOverrides.has(group.provider),
      isNarrowed,
    });
    const shown = collapsed ? [] : visible;
    return [
      {
        kind: "provider",
        key: `provider:${group.provider}`,
        provider: group.provider,
        label: group.label,
        collapsible: !isNarrowed,
        collapsed,
        modelCount: visible.length,
      },
      ...shown.map((choice, index) => ({
        kind: "model" as const,
        key: `model:${choice.key}`,
        choice,
        isFirst: index === 0,
        isLast: index === shown.length - 1,
      })),
      ...(!collapsed && notice
        ? [{ kind: "notice" as const, key: `notice:${group.provider}`, text: notice, action: group.noticeAction }]
        : []),
    ];
  });
}

export function withAutoDenied(
  choices: ReadonlyArray<PermissionModeChoice>,
  reason: string | null,
): ReadonlyArray<PermissionModeChoice> {
  if (!reason) return choices;
  return choices.map((choice) =>
    choice.mode === "auto" && !choice.disabledReason ? { ...choice, disabledReason: reason } : choice,
  );
}

export function shownPermissionMode(
  mode: PermissionMode,
  choices: ReadonlyArray<PermissionModeChoice>,
): PermissionMode {
  return choices.some((choice) => choice.mode === mode) ? mode : (choices[0]?.mode ?? mode);
}

export function runOptionsFor(choice: ModelChoice, options: Partial<PickerRunOptions>): Partial<PickerRunOptions> {
  return {
    ...(options.reasoningEffort !== undefined && choice.efforts.includes(options.reasoningEffort)
      ? { reasoningEffort: options.reasoningEffort }
      : {}),
    ...(options.fastMode !== undefined && choice.supportsFastMode ? { fastMode: options.fastMode } : {}),
  };
}

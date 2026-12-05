import { providerDefaultModel } from "@solus/contracts/provider-model-settings";
import { modelProfileForAgent } from '@solus/contracts/provider-instance-models'
import { MODEL_PROFILES, isLegacyModel } from "@solus/contracts/types";
import type { AgentId, AgentMetadata, ModelProfile, ReasoningEffort } from "@solus/contracts/types";

export interface PickerSelection {
  provider: AgentId;
  modelId: string | null;
  reasoningEffort: ReasoningEffort;
  fastMode: boolean;
}

export type ModelPickerColumn = "rail" | "model" | "reasoning" | "footer";

interface SessionSettingsShortcutTarget {
  isPrimary: boolean;
  tabId?: string;
  targetTabId?: string;
}

export function isSessionSettingsShortcutTarget({
  isPrimary,
  tabId,
  targetTabId,
}: SessionSettingsShortcutTarget): boolean {
  return targetTabId === undefined ? isPrimary : targetTabId === tabId;
}

interface ModelPickerNavigation {
  key: string;
  column: ModelPickerColumn;
  index: number;
  columnLength: number;
  oppositeColumnLength: number;
  preferredOppositeIndex: number;
  footerLength?: number;
  railIndex?: number;
}

const CROSSING_KEY = {
  model: "ArrowRight",
  reasoning: "ArrowLeft",
  footer: "ArrowUp",
  rail: "ArrowRight",
} satisfies { [column in ModelPickerColumn]: string };

function sidewaysTarget({
  key,
  column,
  index,
  columnLength,
  railIndex,
}: Pick<ModelPickerNavigation, "key" | "column" | "index" | "columnLength" | "railIndex">): { column: ModelPickerColumn; index: number } | null | undefined {
  if (key === "ArrowLeft" && column === "model" && railIndex !== undefined) return { column: "rail", index: railIndex };
  if (column !== "footer" || (key !== "ArrowLeft" && key !== "ArrowRight")) return undefined;
  if (key === "ArrowRight" && index === columnLength - 1) return null;
  return { column, index: Math.max(0, index + (key === "ArrowRight" ? 1 : -1)) };
}

export function modelPickerNavigationTarget({
  key,
  column,
  index,
  columnLength,
  oppositeColumnLength,
  preferredOppositeIndex,
  footerLength = 0,
  railIndex,
}: ModelPickerNavigation): { column: ModelPickerColumn; index: number } | null {
  const sideways = sidewaysTarget({ key, column, index, columnLength, railIndex });
  if (sideways !== undefined) return sideways;
  if (key === "ArrowUp" && column !== "footer") return { column, index: Math.max(0, index - 1) };
  if (key === "ArrowDown") {
    if (column !== "footer" && index === columnLength - 1 && footerLength > 0) return { column: "footer", index: 0 };
    return { column, index: Math.min(columnLength - 1, index + 1) };
  }
  if (key === "Home") return { column, index: 0 };
  if (key === "End") return { column, index: columnLength - 1 };

  if (key !== CROSSING_KEY[column] || oppositeColumnLength === 0) return null;

  return {
    column: column === "model" ? "reasoning" : "model",
    index: Math.min(Math.max(0, preferredOppositeIndex), oppositeColumnLength - 1),
  };
}

export function modelOptionsFor(
  provider: AgentId,
  metadataByAgent: Record<string, AgentMetadata | null>,
): Array<{ id: string; label: string }> {
  const metaModels = metadataByAgent[provider]?.models ?? [];
  if (metaModels.length > 0 || metadataByAgent[provider]?.modelProfiles) return metaModels;
  const profiles = MODEL_PROFILES[provider];
  return profiles
    ? Object.entries(profiles).map(([id, profile]) => ({ id, label: profile.label }))
    : [];
}

interface ModelOption {
  id: string;
  label: string;
}

export const LEGACY_SECTION_VALUE = "solus:legacy-models";

export function splitLegacyModels(
  provider: AgentId,
  models: readonly ModelOption[],
  profiles?: Record<string, ModelProfile>,
): { current: ModelOption[]; legacy: ModelOption[] } {
  const current: ModelOption[] = [];
  const legacy: ModelOption[] = [];
  for (const model of models) {
    (isLegacyModel(provider, model.id, profiles) ? legacy : current).push(model);
  }
  return { current, legacy };
}

export function defaultModelIdFor(
  provider: AgentId,
  metadataByAgent: Record<string, AgentMetadata | null>,
  savedModel?: string,
): string | null {
  const metadata = metadataByAgent[provider];
  const profiles = metadata?.modelProfiles ?? MODEL_PROFILES[provider] ?? {};
  return providerDefaultModel(provider, savedModel, profiles) ?? metadata?.defaultModel ?? Object.keys(profiles)[0] ?? null;
}

export function reasoningLevelsFor(provider: AgentId, modelId: string | null, metadata?: AgentMetadata | null): ReasoningEffort[] {
  return modelProfileForAgent(provider, modelId, metadata)?.reasoningLevels ?? ["low", "medium", "high"];
}

export function defaultReasoningFor(
  provider: AgentId,
  modelId: string | null,
  metadata?: AgentMetadata | null,
): ReasoningEffort | null {
  return modelProfileForAgent(provider, modelId, metadata)?.defaultReasoningEffort ?? null;
}

export function supportsFastModeFor(provider: AgentId, modelId: string | null, metadata?: AgentMetadata | null): boolean {
  return modelProfileForAgent(provider, modelId, metadata)?.supportsFastMode ?? false;
}

export function clampReasoningEffort(
  provider: AgentId,
  modelId: string | null,
  effort: ReasoningEffort,
): ReasoningEffort {
  const profile = MODEL_PROFILES[provider]?.[modelId ?? ""];
  if (!profile) return effort;
  if (profile.reasoningLevels.includes(effort)) return effort;
  return profile.defaultReasoningEffort ?? "high";
}

export function pickModelIn(selection: PickerSelection, agent: AgentId, modelId: string): void {
  selection.provider = agent;
  selection.modelId = modelId;
  selection.reasoningEffort = clampReasoningEffort(agent, modelId, selection.reasoningEffort);
  selection.fastMode = false;
}

export type ModelPickerPick = "model" | "effort" | "fast-mode" | "agent" | "permission-mode";

export function pickClosesModelPicker(pick: ModelPickerPick): boolean {
  return pick === "effort" || pick === "permission-mode";
}

export type ModelPickerFocusReason = "open" | "model-picked" | "shortcut";

export interface ModelPickerFocus {
  column: ModelPickerColumn;
  value: string | null;
}

export function modelPickerFocusTarget({
  reason,
  modelId,
  effort,
  levels,
}: {
  reason: ModelPickerFocusReason;
  modelId: string | null;
  effort: ReasoningEffort;
  levels: readonly ReasoningEffort[];
}): ModelPickerFocus {
  if (reason === "open" || levels.length === 0) return { column: "model", value: modelId };
  return { column: "reasoning", value: levels.includes(effort) ? effort : levels[0] };
}

export function reservedReasoningRows(
  agentIds: readonly AgentId[],
  metadataByAgent: Record<string, AgentMetadata | null>,
): number {
  let deepest = 0;
  for (const agentId of agentIds) {
    const metadata = metadataByAgent[agentId];
    for (const model of modelOptionsFor(agentId, metadataByAgent)) {
      deepest = Math.max(deepest, reasoningLevelsFor(agentId, model.id, metadata).length);
    }
  }
  return deepest;
}

export function offersFastMode(
  agentIds: readonly AgentId[],
  metadataByAgent: Record<string, AgentMetadata | null>,
): boolean {
  return agentIds.some(
    (agentId) =>
      agentId === "codex" &&
      modelOptionsFor(agentId, metadataByAgent).some((model) => supportsFastModeFor(agentId, model.id, metadataByAgent[agentId])),
  );
}

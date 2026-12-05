import type { AgentId, PlanReference, ReasoningEffort, WorkReference } from "@solus/contracts/types";

export { default as PromptComposer } from "./prompt-composer.svelte";
export type { PickerSelection } from "../../pickers/lib/picker-selection";

export interface PromptComposerSubmit {
  text: string;
  provider: AgentId;
  modelId: string | null;
  reasoningEffort: ReasoningEffort;
  fastMode: boolean;
  planRefs: PlanReference[];
  workRefs: WorkReference[];
}

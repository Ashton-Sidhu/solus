<script lang="ts">
  import type { AppCaller } from "@solus/contracts/apps";
  import FlowCanvas from "./FlowCanvas.svelte";
  import RunFlowNode from "./RunFlowNode.svelte";
  import { setRunFlowView } from "./lib/flow-views";
  import { runFlow } from "./lib/run-flow";
  import type { RunGraph } from "./lib/run-graph";

  interface Props {
    runId: string;
    graph: RunGraph;
    caller: AppCaller;
    triggerName: string;
    triggerDetail: string;
    selectedStep: string | null;
    onSelectStep: (name: string) => void;
    now: number;
  }
  let { runId, graph, caller, triggerName, triggerDetail, selectedStep, onSelectStep, now }: Props = $props();

  setRunFlowView({
    get now() {
      return now;
    },
    get selectedStep() {
      return selectedStep;
    },
    selectStep: (name) => onSelectStep(name),
  });

  const flow = $derived(runFlow(graph, { caller, name: triggerName, detail: triggerDetail }));
  const nodeTypes = { trigger: RunFlowNode, step: RunFlowNode };
</script>

<FlowCanvas
  nodes={flow.nodes}
  edges={flow.edges}
  {nodeTypes}
  label="The steps of the run"
  fitKey="{runId}:{flow.nodes.length}"
  class="h-[470px] flex-1 @max-[48rem]/pane:h-[400px]"
  testId="app-run-graph"
/>

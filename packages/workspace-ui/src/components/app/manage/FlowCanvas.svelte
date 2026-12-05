<script lang="ts">
  import { Background, BackgroundVariant, Panel, SvelteFlow, type Edge, type Node, type NodeTypes } from "@xyflow/svelte";
  import "@xyflow/svelte/dist/style.css";
  import { runtime } from "../../../contexts";
  import FlowZoomControl from "./FlowZoomControl.svelte";
  import { canvasTakesTouch } from "./lib/flow";

  interface Props {
    nodes: Node[];
    edges: Edge[];
    nodeTypes: NodeTypes;
    label: string;
    fitKey: string;
    class: string;
    testId: string;
  }
  let { nodes: givenNodes, edges, nodeTypes, label, fitKey, class: className, testId }: Props = $props();

  let nodes = $derived(givenNodes);

  const MIN_ZOOM = 0.4;
  const MAX_ZOOM = 1.5;
  const PRO_OPTIONS = { hideAttribution: true };

  function holdTouch(event: TouchEvent) {
    if (!canvasTakesTouch(event.touches.length, runtime.isTouchDevice)) event.stopPropagation();
  }
</script>

<div
  class="relative min-w-0 overflow-hidden rounded-2xl bg-background shadow-[shadow:var(--elev-lift)] [--xy-background-color:transparent] [--xy-background-pattern-color:var(--hairline-strongest)] [--xy-edge-stroke-width:1.5] [--xy-edge-stroke:color-mix(in_oklch,var(--foreground)_22%,transparent)] [--xy-handle-background-color:transparent] [--xy-handle-border-color:transparent] dark:bg-card pointer-coarse:[&_.svelte-flow\_\_pane]:[touch-action:pan-x_pan-y]! {className}"
  role="group"
  aria-label={label}
  data-testid={testId}
  ontouchstartcapture={holdTouch}
>
  {#key fitKey}
    <SvelteFlow
      bind:nodes={() => nodes, (next) => (nodes = next)}
      {edges}
      {nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      disableKeyboardA11y
      deleteKey={null}
      selectionKey={null}
      multiSelectionKey={null}
      zoomOnScroll={false}
      zoomOnDoubleClick={false}
      preventScrolling={false}
      proOptions={PRO_OPTIONS}
    >
      <Background variant={BackgroundVariant.Dots} gap={18} size={1.5} />
      <Panel position="bottom-right">
        <FlowZoomControl minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} />
      </Panel>
    </SvelteFlow>
  {/key}
</div>

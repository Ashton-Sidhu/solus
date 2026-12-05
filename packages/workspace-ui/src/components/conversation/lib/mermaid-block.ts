import DOMPurify from "dompurify";
import type { DiagramType, MountOptions, Mounted } from "pele/lazy";
import type { Action } from "svelte/action";

export { isMermaidFence, mermaidRenderMode, MERMAID_SOURCE_INFO, type MermaidRenderMode } from "@solus/document-model/fences";

export type Pele = typeof import("pele/lazy");



let coreLoad: Promise<Pele> | null = null;
const typeLoads = new Map<DiagramType, Promise<boolean>>();

function loadCore(): Promise<Pele> {
  coreLoad ??= import("pele/lazy");
  const load = coreLoad;
  load.catch(() => {
    if (coreLoad === load) coreLoad = null;
  });
  return load;
}

function loadType(pele: Pele, type: DiagramType): Promise<boolean> {
  let load = typeLoads.get(type);
  if (!load) {
    load = pele.load(type);
    typeLoads.set(type, load);
    load.catch(() => typeLoads.delete(type));
  }
  return load;
}

export function preloadMermaid(): void {
  void loadCore().catch(() => {});
}

export async function loadDiagramRenderer(source: string): Promise<Pele | null> {
  try {
    const pele = await loadCore();
    let type: DiagramType | null = null;
    try {
      type = pele.detectType(source);
    } catch {
    }
    if (type) await loadType(pele, type);
    return pele;
  } catch {
    return null;
  }
}

let purifier: ReturnType<typeof DOMPurify> | null = null;


function sanitizeDiagramSvg(svg: string): Node {
  purifier ??= DOMPurify(window);
  return purifier.sanitize(svg, {
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    FORBID_TAGS: ["a", "image", "foreignObject", "style"],
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  });
}

export function describeDiagramError(message: string): string {
  const lines = message.split("\n").map((line) => line.trimEnd()).filter(Boolean);
  const expecting = lines.find((line) => line.startsWith("Expecting"));
  return expecting ? `${lines[0]} ${expecting}` : (lines[0] ?? "This diagram could not be drawn.");
}

export interface MermaidDiagramParams {
  pele: Pele;
  source: string;
  onRender: () => void;
  onError: (message: string) => void;
}

export const mermaidDiagram: Action<HTMLElement, MermaidDiagramParams> = (element, initial) => {
  let params = initial;
  const options = (): MountOptions => ({
    links: false,
    images: false,
    zoom: false,
    autoDirection: false,
    fontSize: 14,
    sanitize: sanitizeDiagramSvg,
    onRender: () => params.onRender(),
    onError: (error) =>
      params.onError(describeDiagramError(error instanceof Error ? error.message : String(error))),
  });
  let mounted: Mounted = params.pele.mount(element, params.source.trim(), options());
  return {
    update(next) {
      const source = next.source.trim();
      const isNewDiagram = next.pele !== params.pele || source !== mounted.source;
      params = next;
      if (!isNewDiagram) return;
      mounted.destroy();
      mounted = params.pele.mount(element, source, options());
    },
    destroy() {
      mounted.destroy();
    },
  };
};

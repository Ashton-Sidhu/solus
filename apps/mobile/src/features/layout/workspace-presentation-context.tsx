import { createContext, type ReactElement, type ReactNode } from "react";

export const WorkspacePresentationHostContext = createContext(false);
export const WorkspaceColumnsRendererContext = createContext<
  ((content: ReactNode, sidebar: ReactNode) => ReactElement) | null
>(null);
export const WorkspaceVisibleRouteContext = createContext<string | null>(null);

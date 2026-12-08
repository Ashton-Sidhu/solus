import type { EnvironmentId } from "@t3tools/contracts";
import { createContext, useContext, useEffect, useRef } from "react";
import { solus } from "./runtime";

export type FrameHeightTarget =
  | { readonly attachmentId: string }
  | { readonly workId: string; readonly contentVersion: number };

interface FrameReportScope {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
}

export const FrameReportScopeContext = createContext<FrameReportScope | null>(null);

const FRAME_HEIGHT_SETTLE_MS = 1000;

export function useFrameHeightReport(
  target: FrameHeightTarget | null,
  storedHeights: ReadonlyArray<readonly [width: number, height: number]> | undefined,
): ((width: number, height: number) => void) | undefined {
  const scope = useContext(FrameReportScopeContext);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sent = useRef(new Map<number, number>());
  useEffect(() => () => clearTimeout(timer.current), []);
  if (scope === null || target === null) return undefined;
  return (width, height) => {
    const measured = { width: Math.round(width), height: Math.ceil(height) };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (measured.width < 120 || measured.width > 4096) return;
      if (measured.height < 1 || measured.height > 20_000) return;
      const known =
        sent.current.get(measured.width) ??
        storedHeights?.find(([storedWidth]) => storedWidth === measured.width)?.[1];
      if (known !== undefined && Math.abs(known - measured.height) <= 1) return;
      const connection = solus.connections.connection(scope.environmentId);
      if (connection?.state.readiness !== "ready") return;
      sent.current.set(measured.width, measured.height);
      void connection.api
        .artifactFrameHeightReport({ sessionId: scope.sessionId, ...measured, ...target })
        .catch(() => {});
    }, FRAME_HEIGHT_SETTLE_MS);
  };
}

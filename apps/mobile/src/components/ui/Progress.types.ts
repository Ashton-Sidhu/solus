export interface ProgressProps {
  readonly value?: number;
  readonly label?: string;
  readonly tone?: "warning" | "danger";
  readonly className?: string;
}

export function clampProgress(value: number | undefined): number | undefined {
  return value === undefined || !Number.isFinite(value)
    ? undefined
    : Math.max(0, Math.min(1, value));
}

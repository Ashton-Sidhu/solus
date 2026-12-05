export interface ViewedPress {
  readonly viewed: boolean;
  readonly version: number;
  readonly awaitingReadAfter: number | undefined;
}

export interface ViewedState {
  readonly key: string;
  readonly presses: Readonly<Record<string, ViewedPress>>;
  readonly error: string | null;
}

export function viewedOverlay(
  presses: Readonly<Record<string, ViewedPress>>,
  reads: number,
): Record<string, boolean> {
  const overlay: Record<string, boolean> = Object.create(null);
  for (const [path, press] of Object.entries(presses))
    if (press.awaitingReadAfter === undefined || press.awaitingReadAfter === reads)
      overlay[path] = press.viewed;
  return overlay;
}

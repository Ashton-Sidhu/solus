import { DEVICE_PRESETS } from '@solus/contracts/browser-types'

export interface ArtifactWidthOption {
  value: string
  label: string
  width: number | null
}

export const ARTIFACT_WIDTH_OPTIONS: readonly ArtifactWidthOption[] = [
  { value: 'fit', label: 'Fit', width: null },
  ...dedupeByWidth(),
]

function dedupeByWidth(): ArtifactWidthOption[] {
  const seen = new Set<number>()
  const options: ArtifactWidthOption[] = []
  for (const preset of DEVICE_PRESETS) {
    if (seen.has(preset.width)) continue
    seen.add(preset.width)
    options.push({ value: String(preset.width), label: `${preset.label} · ${preset.width}`, width: preset.width })
  }
  return options.sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
}

export function artifactWidthFor(value: string): number | null {
  return ARTIFACT_WIDTH_OPTIONS.find((option) => option.value === value)?.width ?? null
}

import type { FileDiffContentsLoader, HunkSeparators } from '@pierre/diffs'
import { DIFFS_THEME_CSS } from '../diffTheme'
import { getDiffThemeName } from '../diff-worker-pool'



const EXPANSION_LINE_COUNT = 20
const COLLAPSED_CONTEXT_THRESHOLD = 10

export interface DiffRenderOptionsInput {
  isDark: boolean
  diffStyle?: 'unified' | 'split'
  lineDiffType?: 'word-alt' | 'none'
  hunkSeparators?: Exclude<HunkSeparators, 'custom'>
  loadDiffFiles?: FileDiffContentsLoader
  disableFileHeader?: boolean
  extraCSS?: string
  onPostRender?: (node: HTMLElement) => void
}

export function diffRenderOptions({
  isDark,
  diffStyle = 'unified',
  lineDiffType = 'word-alt',
  hunkSeparators = 'line-info-basic',
  loadDiffFiles,
  disableFileHeader = true,
  extraCSS,
  onPostRender,
}: DiffRenderOptionsInput) {
  return {
    theme: getDiffThemeName(isDark),
    themeType: isDark ? ('dark' as const) : ('light' as const),
    diffStyle,
    diffIndicators: 'classic' as const,
    lineDiffType,
    overflow: 'wrap' as const,
    hunkSeparators,
    disableFileHeader,
    unsafeCSS: extraCSS ? `${DIFFS_THEME_CSS}\n${extraCSS}` : DIFFS_THEME_CSS,
    disableErrorHandling: loadDiffFiles == null,
    loadDiffFiles,
    expansionLineCount: loadDiffFiles ? EXPANSION_LINE_COUNT : undefined,
    collapsedContextThreshold: loadDiffFiles ? COLLAPSED_CONTEXT_THRESHOLD : undefined,
    onPostRender,
  }
}

export interface ChangeRequestTerminology {
  readonly shortLabel: string
  readonly shortLabelWithArticle: string
  readonly singular: string
  readonly plural: string
}

export interface SourceControlIcon {
  readonly viewBox: string
  readonly gradients?: ReadonlyArray<SourceControlIconGradient>
  readonly paths: ReadonlyArray<SourceControlIconPath>
}

interface SourceControlIconGradient {
  readonly id: string
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly transform?: string
  readonly stops: ReadonlyArray<{
    readonly offset: number
    readonly color: string
    readonly opacity?: number
  }>
}

type SourceControlIconPaint = string | { readonly gradient: string }

interface SourceControlIconPath {
  readonly d: string
  readonly fill?: SourceControlIconPaint
  readonly fillRule?: 'evenodd' | 'nonzero'
  readonly fillOpacity?: number
  readonly stroke?: string
  readonly strokeWidth?: number
}

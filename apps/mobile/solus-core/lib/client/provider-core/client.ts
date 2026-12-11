export interface ProviderIcon {
  readonly viewBox: string
  readonly fill: { readonly light: string; readonly dark: string }
  readonly paths: ReadonlyArray<{
    readonly d: string
    readonly fillRule?: 'evenodd' | 'nonzero'
    readonly fill?: { readonly light: string; readonly dark: string }
    readonly gradient?: ProviderIconGradient
  }>
}

interface ProviderIconGradient {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly stops: ReadonlyArray<{ readonly offset: number; readonly color: string }>
}

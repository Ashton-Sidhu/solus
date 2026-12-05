
import { cssFontFamilies } from '../../../lib/font-family'

export type FontCatalogStatus =
  | 'unknown'
  | 'granted'
  | 'unavailable'

type LocalFontsQuery = () => Promise<ReadonlyArray<{ readonly family: string }>>

function localFontsQuery(): LocalFontsQuery | undefined {
  const host = globalThis as { queryLocalFonts?: LocalFontsQuery }
  return host.queryLocalFonts
}

class FontCatalog {
  status = $state<FontCatalogStatus>(localFontsQuery() === undefined ? 'unavailable' : 'unknown')
  families = $state<readonly string[]>([])

  private load: Promise<void> | null = null
  private grantedProbeStarted = false

  discover(): void {
    if (this.status !== 'unknown' || this.load !== null) return
    const query = localFontsQuery()
    if (query === undefined) {
      this.status = 'unavailable'
      return
    }
    this.load = query
      .call(globalThis)
      .then((fonts) => {
        const families = [...new Set(fonts.map((font) => font.family))]
          .filter((family) => !family.startsWith('.'))
          .sort((left, right) => left.localeCompare(right))
        if (families.length === 0) {
          this.status = 'unavailable'
          return
        }
        this.families = families
        this.status = 'granted'
      })
      .catch(() => {
        this.status = 'unavailable'
      })
      .finally(() => {
        this.load = null
      })
  }

  probeGrantedPermission(): void {
    if (this.grantedProbeStarted || this.status !== 'unknown') return
    this.grantedProbeStarted = true
    const permissions = globalThis.navigator?.permissions
    if (permissions === undefined) return
    const localFonts = 'local-fonts' as PermissionName
    permissions.query({ name: localFonts }).then(
      (result) => {
        if (result.state === 'granted') this.discover()
      },
      () => {
      },
    )
  }
}

export const fontCatalog = new FontCatalog()

const FONT_PROBE_TEXT = 'mmmmmmmmMMWli1O0@# fjord'
let probeContext: CanvasRenderingContext2D | null | undefined

function probeWidth(fontList: string): number | null {
  if (probeContext === undefined) probeContext = document.createElement('canvas').getContext('2d')
  if (probeContext === null) return null
  probeContext.font = `16px ${fontList}`
  return probeContext.measureText(FONT_PROBE_TEXT).width
}

export function isFontFamilyAvailable(family: string): boolean {
  const families = cssFontFamilies(family)
  if (families === null) return false
  if (/^(system-ui|sans-serif|serif|monospace|ui-monospace)$/i.test(families)) return true
  try {
    for (const generic of ['monospace', 'serif', 'sans-serif']) {
      const baseline = probeWidth(generic)
      const candidate = probeWidth(`${families}, ${generic}`)
      if (baseline === null || candidate === null) return false
      if (candidate !== baseline) return true
    }
    return false
  } catch {
    return false
  }
}

const MONOSPACE_PROBE_VARIANTS = ['normal 400', 'normal 700', 'italic 400', 'italic 700'] as const
const MONOSPACE_PROBE_GLYPHS = ['i', 'M', 'W', '0', '@', '#', '.', ' '] as const
const MONOSPACE_ADVANCE_TOLERANCE = 0.01

export function isMonospaceFamily(family: string): boolean {
  const families = cssFontFamilies(family)
  if (families === null) return true
  try {
    if (probeContext === undefined) probeContext = document.createElement('canvas').getContext('2d')
    if (probeContext === null) return true
    const context = probeContext
    for (const variant of MONOSPACE_PROBE_VARIANTS) {
      context.font = `${variant} 32px ${families}, monospace`
      const advances = MONOSPACE_PROBE_GLYPHS.map((glyph) => context.measureText(glyph).width)
      const reference = advances[0]
      if (reference === undefined || reference <= 0) continue
      if (advances.some((advance) => Math.abs(advance - reference) >= MONOSPACE_ADVANCE_TOLERANCE)) return false
    }
    return true
  } catch {
    return true
  }
}

import type { HostOperatingSystem } from '@solus/contracts/types'

/** One filled part of a mark. `currentColor` takes the colour of the text around it. */
export interface LogoPart {
  d: string
  fill: string
  /** An outline in the text colour, so a dark part still shows on a dark tile. */
  outline?: true
}

/** A mark in its colours, drawn the same on desktop, web, and mobile. */
export interface OperatingSystemLogo {
  viewBox: string
  parts: readonly LogoPart[]
}

/**
 * The marks fill a 24-unit drawing, padded to 24 × 24/20 so that `size` means the
 * same as for the outline icons beside them, which keep inside a 20-unit box.
 */
const PADDED_BOX = '-2.4 -2.4 28.8 28.8'

function mark(parts: LogoPart[]): OperatingSystemLogo {
  return { viewBox: PADDED_BOX, parts }
}

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`
}

const TUX_BLACK = '#1F1F1F'
const TUX_WHITE = '#F7F7F2'
const TUX_YELLOW = '#F2B21B'

export const operatingSystemLogos = {
  // Apple's mark from Simple Icons (CC0), in one colour as Apple draws it: the text colour.
  macos: mark([{ d: 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701', fill: 'currentColor' }]),
  // The Windows 11 panes, lighter at the top left as the mark is lit.
  windows: mark([
    { d: 'M0 0h11.377v11.372H0Z', fill: '#2B9AF3' },
    { d: 'M12.623 0H24v11.372H12.623Z', fill: '#1488E8' },
    { d: 'M0 12.623h11.377V24H0Z', fill: '#1488E8' },
    { d: 'M12.623 12.623H24V24H12.623Z', fill: '#0067C0' },
  ]),
  // Tux, in his colours. His body is outlined so he shows on a dark tile.
  linux: mark([
    { d: ellipse(12, 12.4, 7.2, 10.2), fill: TUX_BLACK, outline: true },
    { d: ellipse(12, 15, 4.7, 6.9), fill: TUX_WHITE },
    { d: ellipse(10.15, 5.9, 1.4, 1.8), fill: TUX_WHITE },
    { d: ellipse(13.85, 5.9, 1.4, 1.8), fill: TUX_WHITE },
    { d: ellipse(10.4, 6.3, 0.7, 0.7), fill: TUX_BLACK },
    { d: ellipse(13.6, 6.3, 0.7, 0.7), fill: TUX_BLACK },
    { d: 'M9.3 8.7Q12 7.4 14.7 8.7Q12 11.2 9.3 8.7Z', fill: TUX_YELLOW },
    { d: ellipse(7.4, 22.3, 3.4, 1.6), fill: TUX_YELLOW },
    { d: ellipse(16.6, 22.3, 3.4, 1.6), fill: TUX_YELLOW },
  ]),
} satisfies Record<HostOperatingSystem, OperatingSystemLogo>

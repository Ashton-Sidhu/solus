

const MARK_ARC_TURNS = [90, 39, 69.4, 32.6, 56.7, 72.3].map((degrees) => degrees / 360)
const ORBIT_RADII = [17, 27, 39, 53, 69, 87, 107, 129]

export interface SkyOrbit {
  radius: number
  dashArray: string
  rotation: number
  opacity: number
}

export const SKY_ORBIT_REACH = ORBIT_RADII[ORBIT_RADII.length - 1] + 8

export const SKY_ORBITS: readonly SkyOrbit[] = ORBIT_RADII.map((radius, index) => {
  const circumference = 2 * Math.PI * radius
  return {
    radius,
    dashArray: MARK_ARC_TURNS.map((turn) => (turn * circumference).toFixed(2)).join(' '),
    rotation: -90 + index * 23,
    opacity: 0.42 - index * 0.035,
  }
})

export const SKY_HEADER_DROP_REM = 1.25

export interface SkyStar {
  x: number
  y: number
  radius: number
  opacity: number
  color: string
  isBright: boolean
}

function starField(count: number, seed: number): SkyStar[] {
  let state = seed
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
  return Array.from({ length: count }, () => {
    const x = Math.round(next() * 1000) / 10
    const y = Math.round(next() * 1000) / 10
    const radius = Math.round((0.35 + next() ** 3 * 0.95) * 100) / 100
    const opacity = Math.round((0.3 + next() * 0.65) * 100) / 100
    const hue = next()
    return {
      x,
      y,
      radius,
      opacity,
      color: hue < 0.12 ? '#ffe6c2' : hue < 0.3 ? '#cfdaff' : '#ffffff',
      isBright: radius > 0.95,
    }
  })
}

export const SKY_STARS: readonly SkyStar[] = starField(64, 7)

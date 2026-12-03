/**
 * Friendly two-noun machine names (for example, "Cedar Harbor").
 * Used as the default name for a new cloud machine during onboarding and creation.
 */

export const MACHINE_NAME_FIRST_NOUNS = [
  'Alder',
  'Amber',
  'Aspen',
  'Basalt',
  'Birch',
  'Bramble',
  'Cedar',
  'Cinder',
  'Clover',
  'Cobalt',
  'Copper',
  'Coral',
  'Cypress',
  'Ember',
  'Falcon',
  'Fern',
  'Flint',
  'Garnet',
  'Glacier',
  'Granite',
  'Hazel',
  'Heron',
  'Iron',
  'Jasper',
  'Juniper',
  'Kestrel',
  'Larch',
  'Linden',
  'Maple',
  'Marble',
  'Onyx',
  'Orchid',
  'Osprey',
  'Pebble',
  'Pine',
  'Quartz',
  'River',
  'Rowan',
  'Slate',
  'Willow',
] as const

export const MACHINE_NAME_SECOND_NOUNS = [
  'Anchor',
  'Anvil',
  'Arch',
  'Atoll',
  'Basin',
  'Beacon',
  'Bridge',
  'Brook',
  'Cairn',
  'Canyon',
  'Citadel',
  'Compass',
  'Cove',
  'Crater',
  'Crest',
  'Delta',
  'Dune',
  'Estuary',
  'Field',
  'Fjord',
  'Forge',
  'Garden',
  'Glade',
  'Grove',
  'Harbor',
  'Hearth',
  'Hollow',
  'Island',
  'Lantern',
  'Ledge',
  'Loom',
  'Meadow',
  'Mesa',
  'Orchard',
  'Outpost',
  'Quarry',
  'Ridge',
  'Summit',
  'Tower',
  'Valley',
] as const

export interface GenerateMachineNameOptions {
  /** Existing machine labels to avoid colliding with (case-insensitive). */
  avoid?: Iterable<string>
  /** Unit-interval source in `[0, 1)`; defaults to `Math.random`. */
  random?: () => number
}

function pickIndex(length: number, random: () => number): number {
  const value = random()
  const clamped = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999999999) : 0
  return Math.floor(clamped * length)
}

/**
 * Generates a readable two-noun machine name such as `"Cedar Harbor"`.
 * Tries random pairs first, then scans from a random start so it avoids every name in `avoid`.
 */
export function generateMachineName(options: GenerateMachineNameOptions = {}): string {
  const random = options.random ?? Math.random
  const taken = new Set<string>()
  if (options.avoid) {
    for (const name of options.avoid) {
      const normalized = name.trim().toLowerCase()
      if (normalized) taken.add(normalized)
    }
  }

  const firstCount = MACHINE_NAME_FIRST_NOUNS.length
  const secondCount = MACHINE_NAME_SECOND_NOUNS.length
  const total = firstCount * secondCount

  for (let attempt = 0; attempt < 24; attempt++) {
    const first = MACHINE_NAME_FIRST_NOUNS[pickIndex(firstCount, random)]!
    const second = MACHINE_NAME_SECOND_NOUNS[pickIndex(secondCount, random)]!
    const candidate = `${first} ${second}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }

  const start = pickIndex(total, random)
  for (let offset = 0; offset < total; offset++) {
    const index = (start + offset) % total
    const first = MACHINE_NAME_FIRST_NOUNS[Math.floor(index / secondCount)]!
    const second = MACHINE_NAME_SECOND_NOUNS[index % secondCount]!
    const candidate = `${first} ${second}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }

  const first = MACHINE_NAME_FIRST_NOUNS[pickIndex(firstCount, random)]!
  const second = MACHINE_NAME_SECOND_NOUNS[pickIndex(secondCount, random)]!
  for (let suffix = 2; ; suffix++) {
    const candidate = `${first} ${second} ${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

import { describe, expect, test } from 'bun:test'
import {
  MACHINE_NAME_FIRST_NOUNS,
  MACHINE_NAME_SECOND_NOUNS,
  generateMachineName,
} from '@solus/contracts/machine-name'

describe('generateMachineName', () => {
  test('returns two capitalized nouns separated by a space', () => {
    const name = generateMachineName({ random: () => 0 })
    expect(name).toBe(`${MACHINE_NAME_FIRST_NOUNS[0]} ${MACHINE_NAME_SECOND_NOUNS[0]}`)
    const parts = name.split(' ')
    expect(parts).toHaveLength(2)
    expect(MACHINE_NAME_FIRST_NOUNS).toContain(parts[0] as (typeof MACHINE_NAME_FIRST_NOUNS)[number])
    expect(MACHINE_NAME_SECOND_NOUNS).toContain(parts[1] as (typeof MACHINE_NAME_SECOND_NOUNS)[number])
  })

  test('avoids existing machine names case-insensitively', () => {
    const firstChoice = `${MACHINE_NAME_FIRST_NOUNS[0]} ${MACHINE_NAME_SECOND_NOUNS[0]}`
    const name = generateMachineName({
      avoid: [firstChoice.toLowerCase()],
      random: () => 0,
    })
    expect(name.toLowerCase()).not.toBe(firstChoice.toLowerCase())
    expect(name).toBe(`${MACHINE_NAME_FIRST_NOUNS[0]} ${MACHINE_NAME_SECOND_NOUNS[1]}`)
  })

  test('falls back to a numbered suffix when every pair is already taken', () => {
    const allPairs: string[] = []
    for (const first of MACHINE_NAME_FIRST_NOUNS) {
      for (const second of MACHINE_NAME_SECOND_NOUNS) {
        allPairs.push(`${first} ${second}`)
      }
    }
    const name = generateMachineName({ avoid: allPairs, random: () => 0 })
    expect(name).toBe(`${MACHINE_NAME_FIRST_NOUNS[0]} ${MACHINE_NAME_SECOND_NOUNS[0]} 2`)
  })
})

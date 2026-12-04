import { expect, test } from 'bun:test'
import { onboard, type OnboardingDeps } from '../../apps/cli/src/lib/onboarding'

function setup() {
  const lines: string[] = []
  const enrollments: Array<Parameters<OnboardingDeps['enroll']>[0]> = []
  let record: ReturnType<OnboardingDeps['cloudMachine']> = null
  const deps: OnboardingDeps = {
    prompter: null,
    log: (line) => { lines.push(line) },
    enroll: async (options) => {
      enrollments.push(options)
      record = {
        registration: {
          hostId: 'machine',
          organizationId: 'org_a',
          issuer: 'https://app.example.test',
          directoryUrl: 'https://app.example.test',
          jwksUrl: 'https://app.example.test/api/auth/jwks',
          generation: 1,
        },
        tunnel: { hostname: 'machine.example.test', proxiedPort: 34118 },
        reach: options.address ? 'direct' : 'tunnel',
      }
      return undefined
    },
    cloudMachine: () => record,
    pairLines: async () => ['Pair this server'],
    setUpProvider: async () => { throw new Error('Provider sign-in needs a terminal') },
  }
  return { deps, lines, enrollments }
}

test('setup without an organization code prints direct pairing details', async () => {
  const { deps, lines, enrollments } = setup()
  await onboard({ dataDir: '/unused' }, deps)
  expect(lines[0]).toBe('Pair this server')
  expect(enrollments).toEqual([])
})

test('setup enrolls an organization machine once and reads its stored address on repeat', async () => {
  const { deps, lines, enrollments } = setup()
  const options = { dataDir: '/unused', link: 'org_ticket@app.example.test', address: 'https://machine.example.test' }
  await onboard(options, deps)
  await onboard(options, deps)
  expect(enrollments).toEqual([{ dataDir: options.dataDir, code: options.link, address: options.address }])
  expect(lines.join('\n')).toContain('Address: https://machine.example.test')
  expect(lines).not.toContain('Pair this server')
})

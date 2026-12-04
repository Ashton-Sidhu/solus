import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseMachineAddress, readCloudMachineRecord } from '../../apps/cli/src/lib/cloud-machine'
import { describeCloudMachine } from '../../apps/cli/src/lib/onboarding'
import { enrollCloudMachine } from '../../apps/cli/src/lib/cloud-machine-enrollment'

const ISSUER = 'https://app.example.test'
const REGISTRATION = { hostId: 'h1', issuer: ISSUER, jwksUrl: `${ISSUER}/api/auth/jwks`, directoryUrl: ISSUER, generation: 1, apiUrl: 'https://api.test' }

let dataDir: string
beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'solus-cli-cloud-machine-')) })
afterEach(() => { rmSync(dataDir, { recursive: true, force: true }) })

test('setup refuses a personal account ticket before looking for a server', async () => {
  await expect(enrollCloudMachine({ dataDir, code: 'set_ticket@app.example.test' })).rejects.toThrow('An organization enrollment code is required.')
})

describe('the machine address', () => {
  test('is an HTTPS origin, normalized', () => {
    expect(parseMachineAddress('https://machine.example.com')).toBe('https://machine.example.com')
    expect(parseMachineAddress(' https://Machine.Example.com:8443/ ')).toBe('https://machine.example.com:8443')
  })

  test('is http only on loopback, for development', () => {
    expect(parseMachineAddress('http://127.0.0.1:34118')).toBe('http://127.0.0.1:34118')
    expect(parseMachineAddress('http://localhost:34118')).toBe('http://localhost:34118')
    expect(() => parseMachineAddress('http://machine.example.com')).toThrow(/must use HTTPS/)
  })

  test('names the machine and nothing else: no path, query, or credentials', () => {
    expect(() => parseMachineAddress('https://machine.example.com/solus')).toThrow(/path or a query/)
    expect(() => parseMachineAddress('https://machine.example.com?x=1')).toThrow(/path or a query/)
    expect(() => parseMachineAddress('https://user:secret@machine.example.com')).toThrow(/user name or a password/)
    expect(() => parseMachineAddress('machine.example.com')).toThrow(/is not an address/)
  })
})

describe('a cloud machine from the command line', () => {
  const writeRecords = (registration: object, link?: object) => {
    writeFileSync(join(dataDir, 'host-registration.json'), JSON.stringify({ version: 1, registration }))
    if (link) writeFileSync(join(dataDir, 'host-link.json'), JSON.stringify({ version: 2, ...link }))
  }

  test('status comes from the records in the data directory, with no call to the server', () => {
    writeRecords({ ...REGISTRATION, organizationId: 'org_b' }, { hostId: 'h1', desired: 'linked', tunnel: { hostname: 'machine.example.com', proxiedPort: 34118 }, reach: 'direct' })
    const record = readCloudMachineRecord(dataDir)
    expect(record).toEqual({ registration: { ...REGISTRATION, organizationId: 'org_b' }, tunnel: { hostname: 'machine.example.com', proxiedPort: 34118 }, reach: 'direct' })
    expect(describeCloudMachine(record!)).toEqual([
      'Solus: cloud host of organization org_b',
      '  Server: h1',
      `  Control plane: ${ISSUER}`,
      '  Solus API: https://api.test',
      '  Address: https://machine.example.com (it must forward to port 34118 on this machine)',
      '  Members of the organization reach this server through Solus. It has no pairing code.',
      '  Live status is not available from the command line: a cloud host trusts no local connection. See the machine in the Solus console.',
    ])
  })

  test('a cloud machine with a tunnel shows the host name of the tunnel, not an address to forward', () => {
    // The server writes `reach` for a tunnel, and a record with none is a tunnel too.
    for (const reach of [{ reach: 'tunnel' }, {}]) {
      writeRecords({ ...REGISTRATION, organizationId: 'org_b' }, { hostId: 'h1', desired: 'linked', tunnel: { hostname: 'h-h1.solus.sh', proxiedPort: 34118 }, ...reach })
      const text = describeCloudMachine(readCloudMachineRecord(dataDir)!).join('\n')
      expect(text).toContain('  Tunnel: h-h1.solus.sh\n')
      expect(text).not.toContain('Address:')
    }
  })

  test('the address of a machine with managed compute needs no forwarding by its operator', () => {
    writeRecords({ ...REGISTRATION, organizationId: 'org_b', hasManagedCompute: true }, { hostId: 'h1', desired: 'linked', tunnel: { hostname: 'vm.provider.example', proxiedPort: 34118 }, reach: 'direct' })
    expect(describeCloudMachine(readCloudMachineRecord(dataDir)!)).toContain('  Address: https://vm.provider.example')
  })

  test('a link Solus cloud did not make yet is said, not invented; a link of another registration is not this machine\'s', () => {
    writeRecords({ ...REGISTRATION, organizationId: 'org_b' }, { hostId: 'h-old', desired: 'linked', tunnel: { hostname: 'old.example.com', proxiedPort: 34118 }, reach: 'direct' })
    const record = readCloudMachineRecord(dataDir)
    expect(record?.tunnel).toBeNull()
    expect(describeCloudMachine(record!).join('\n')).toContain('Reachable from the internet: not yet. Restart the server so that it asks Solus cloud again.')
  })

  test('only a registration that names an organization is a cloud machine', () => {
    expect(readCloudMachineRecord(dataDir)).toBeNull()
    writeRecords(REGISTRATION, { hostId: 'h1', desired: 'linked', tunnel: { hostname: 'h-h1.solus.sh', proxiedPort: 34118 } })
    expect(readCloudMachineRecord(dataDir)).toBeNull()
    writeFileSync(join(dataDir, 'host-registration.json'), '{ not json')
    expect(readCloudMachineRecord(dataDir)).toBeNull()
  })

})

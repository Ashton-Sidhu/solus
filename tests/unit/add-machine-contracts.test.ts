import { describe, expect, test } from 'bun:test'
import { rankAddMachineCandidates, sshUnreachableReason, sshUserOf, userOfHome, withSshUser } from '@solus/client-core/add-machine-candidates'
import { classifyPairSecret } from '@solus/client-core/pairing'
import { addMachineOutcomeAnswers, formatCheckCode, normalizeCheckCode, readAddMachineOutcome } from '@solus/contracts/add-machine'
import { hostPairRequestSchema } from '@solus/contracts/host-pairing'

describe('classifyPairSecret', () => {
  test('a password is not a pairing code, so nothing may be sent', () => {
    expect(classifyPairSecret('hunter2!Windows')).toBeNull()
    expect(classifyPairSecret('12345')).toBeNull()
    expect(classifyPairSecret('1234567')).toBeNull()
  })

  test('a 6-digit code is accepted with the spacing people type', () => {
    expect(classifyPairSecret('123456')).toEqual({ kind: 'code', code: '123456' })
    expect(classifyPairSecret(' 123 456 ')).toEqual({ kind: 'code', code: '123456' })
    expect(classifyPairSecret('123-456')).toEqual({ kind: 'code', code: '123456' })
  })

  test('a pair link carries its own address', () => {
    expect(classifyPairSecret('http://10.10.1.10:3000/pair#token=abc')).toEqual({ kind: 'link', url: 'http://10.10.1.10:3000', pairToken: 'abc' })
  })
})

describe('rankAddMachineCandidates', () => {
  const ask = { url: 'http://10.10.1.10:3000', hint: 'my windows machine', reason: 'Run work there.' }

  // WHY: the join needs less than SSH, so the agent's address joins first, with the alias as SSH next.
  test('an SSH alias that resolves to the agent address comes first: it joins there, with SSH next', () => {
    const rows = rankAddMachineCandidates(ask, {
      reachable: [],
      ssh: [
        { target: 'build-box', label: 'build-box', source: 'ssh-config', hostName: '10.10.1.20' },
        { target: 'solus-windows', label: 'solus-windows', source: 'ssh-config', hostName: '10.10.1.10' },
      ],
      nearby: [],
    })
    expect(rows[0]).toMatchObject({ label: 'solus-windows', way: 'code', sshTarget: 'solus-windows', url: 'http://10.10.1.10:3000', isMatch: true })
    expect(rows).toHaveLength(2)
  })

  test('an SSH row is named by its alias, and its detail is the address SSH reaches', () => {
    // WHY: the name and the address are separate lines of the row; a name that repeats the address crowds the card.
    const rows = rankAddMachineCandidates({ reason: 'x' }, {
      reachable: [],
      ssh: [{ target: 'ashto@solus-windows:2222', label: 'solus-windows -> 10.10.1.10', source: 'ssh-config', hostName: '10.10.1.10' }],
      nearby: [],
    })
    expect(rows[0]).toMatchObject({ label: 'solus-windows', detail: 'ashto@10.10.1.10:2222', sshTarget: 'ashto@solus-windows:2222' })
  })

  test('a code this client can make beats SSH for the same machine', () => {
    const rows = rankAddMachineCandidates(ask, {
      reachable: [{ serverId: 'win', label: 'sidhu', url: 'http://10.10.1.10:3000', canMint: true }],
      ssh: [{ target: 'solus-windows', label: 'solus-windows', source: 'ssh-config', hostName: '10.10.1.10' }],
      nearby: [],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ way: 'code', minted: true, serverId: 'win' })
  })

  test('an address no source knows is still offered, as the code way', () => {
    const rows = rankAddMachineCandidates({ url: 'http://10.10.1.99:3000', reason: 'x' }, { reachable: [], ssh: [], nearby: [] })
    expect(rows).toEqual([expect.objectContaining({ way: 'code', url: 'http://10.10.1.99:3000', isMatch: true })])
  })

  // WHY: an approval request needs somebody at the machine, and a found machine
  // may have no screen, so no row chooses it; the person can on the card. The
  // order is the one a drop on the host map uses (docs/host-map.md): a join with
  // no code, then SSH to the found address, then a code.
  test('no row is an approval request: a found machine and a host this client cannot make a code on join first, with SSH next', () => {
    const rows = rankAddMachineCandidates({ reason: 'x' }, {
      reachable: [{ serverId: 'pi', label: 'pi', url: 'http://10.10.1.30:3000', canMint: false }],
      ssh: [],
      nearby: [{ label: 'nas', url: 'http://10.10.1.40:3000' }],
    })
    expect(rows.map((row) => [row.label, row.way, row.sshTarget, row.url])).toEqual([
      ['nas', 'code', '10.10.1.40', 'http://10.10.1.40:3000'],
      ['pi', 'code', '10.10.1.30', 'http://10.10.1.30:3000'],
    ])
  })

  // WHY: SSH answers on a machine's own address, not on a tunnel or a public name.
  test('an https address is not tried over SSH', () => {
    const rows = rankAddMachineCandidates({ reason: 'x' }, {
      reachable: [{ serverId: 'tunnel', label: 'tunnel', url: 'https://box.example.com', canMint: false }],
      ssh: [],
      nearby: [],
    })
    expect(rows[0]).toMatchObject({ way: 'code', url: 'https://box.example.com' })
    expect(rows[0]?.sshTarget).toBeUndefined()
  })

  // WHY: the join needs less than SSH, so it comes first; when SSH is next, the
  // config names the user and the key for that machine, so its target is the one tried.
  test('a found machine at an SSH config address joins first, with the config target as SSH', () => {
    const rows = rankAddMachineCandidates({ reason: 'x' }, {
      reachable: [],
      ssh: [{ target: 'ashto@solus-windows', label: 'solus-windows', source: 'ssh-config', hostName: '10.10.1.10' }],
      nearby: [{ label: 'DESKTOP-7', url: 'http://10.10.1.10:3000' }],
    })
    expect(rows).toEqual([expect.objectContaining({ key: 'nearby:http://10.10.1.10:3000', way: 'code', sshTarget: 'ashto@solus-windows', url: 'http://10.10.1.10:3000' })])
  })

  // WHY: the row's mark is the machine's operating system. A nearby server announces
  // it, and a row merged with an SSH row at the same address must not lose it.
  test('a row shows the operating system that a nearby server announced, also when it merges with an SSH row', () => {
    const rows = rankAddMachineCandidates({ reason: 'x' }, {
      reachable: [],
      ssh: [{ target: 'solus-windows', label: 'solus-windows', source: 'ssh-config', hostName: '10.10.1.10' }],
      nearby: [{ label: 'nas', url: 'http://10.10.1.40:3000', os: 'linux' }, { label: 'DESKTOP-7', url: 'http://10.10.1.10:3000', os: 'windows' }],
    })
    expect(rows.map((row) => [row.label, row.way, row.sshTarget, row.os])).toEqual([['DESKTOP-7', 'code', 'solus-windows', 'windows'], ['nas', 'code', '10.10.1.40', 'linux']])
  })

  test('the user of an SSH target is the one the person types, and empty leaves SSH to choose', () => {
    expect(sshUserOf('ashto@solus-windows:2222')).toBe('ashto')
    expect(withSshUser('ashto@solus-windows:2222', 'sidhu')).toBe('sidhu@solus-windows:2222')
    expect(withSshUser('10.10.1.237', ' sidhu ')).toBe('sidhu@10.10.1.237')
    expect(withSshUser('ashto@10.10.1.10', '')).toBe('10.10.1.10')
    expect(userOfHome('/Users/sidhu')).toBe('sidhu')
    expect(userOfHome('C:\\Users\\ashto')).toBe('ashto')
    expect(userOfHome(undefined)).toBe('')
  })

  // WHY: only a machine SSH cannot connect to falls back to a code; a refused key asks for the password.
  test('a failed SSH connection is told from a refused key', () => {
    expect(sshUnreachableReason('Solus could not read 10.10.1.237. ssh: connect to host 10.10.1.237 port 22: Connection refused')).toBe('connection refused')
    expect(sshUnreachableReason('ssh: connect to host box port 22: Operation timed out')).toBe('operation timed out')
    expect(sshUnreachableReason('10.10.1.237 refused the SSH keys this computer offered.')).toBeNull()
  })

  test("the person's words rank a machine with no address match", () => {
    const rows = rankAddMachineCandidates({ hint: 'the windows box', reason: 'x' }, {
      reachable: [],
      ssh: [{ target: 'linux-vm', label: 'linux-vm', source: 'ssh-config' }, { target: 'solus-windows', label: 'solus-windows', source: 'ssh-config' }],
      nearby: [],
    })
    expect(rows.map((row) => [row.sshTarget, row.isMatch])).toEqual([['solus-windows', true], ['linux-vm', false]])
  })
})

describe('add machine contracts', () => {
  test('check codes read unambiguously and normalize as typed', () => {
    const code = formatCheckCode(() => 0)
    expect(code).toBe('2222-2222')
    expect(normalizeCheckCode('k7qm2xfd')).toBe('K7QM-2XFD')
    expect(normalizeCheckCode('K7QM-2XF0')).toBeNull()
  })

  test("the card's answer round-trips and a malformed one is refused", () => {
    const outcome = { status: 'added', installationId: 'win', way: 'ssh' } as const
    expect(readAddMachineOutcome(addMachineOutcomeAnswers(outcome))).toEqual(outcome)
    expect(readAddMachineOutcome({ status: 'added', installationId: 'win', way: 'magic' })).toBeNull()
    expect(readAddMachineOutcome({ status: 'declined' })).toEqual({ status: 'declined' })
  })

  // WHY: a host that the target's network trusts joins with no code, so no person
  // has to be at the target; a code and a check code together are two ways at once.
  test('hostsPair takes a pairing code, a check code, or neither, never both', () => {
    expect(hostPairRequestSchema.safeParse({ url: 'http://x', code: '123456' }).success).toBe(true)
    expect(hostPairRequestSchema.safeParse({ url: 'http://x', checkCode: 'K7QM-2XFD' }).success).toBe(true)
    expect(hostPairRequestSchema.safeParse({ url: 'http://x' }).success).toBe(true)
    expect(hostPairRequestSchema.safeParse({ url: 'http://x', code: '123456', checkCode: 'K7QM-2XFD' }).success).toBe(false)
  })
})

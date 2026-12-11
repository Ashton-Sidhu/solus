import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import type { UpdateAccountSettings } from '@solus/client-core/sdk/generated/cloud-api/types'
import { valueOf } from '@solus/client-core/sdk/cloud-api'
import { agentProfileKeyOf, type AgentProfileFileEntry } from '@solus/contracts/agent-profile'
import { cloudModeScenario } from '../../src/cloud-mode'
import { ownedRegisteredHost, statusOf } from '../../src/cloud-fixtures'
import { accountCloud } from '../../src/cloud-sign-in'

export default cloudModeScenario('settings sync: one client\'s setting reaches the other, a stale write is refused, the profile reaches a host', async (ctx) => {
  const desktop = await ctx.signIn('alice')
  const mobile = await ctx.signIn('alice', 'mobile')

  const onDesktop = accountCloud(ctx.stack, desktop)
  const onMobile = accountCloud(ctx.stack, mobile)

  ctx.step('the desktop patches a personal setting through the account route')
  const original = valueOf(await onDesktop.getAccountSettings())
  const wasSet = original.settings.themeMode !== undefined
  const next = original.settings.themeMode === 'dark' ? 'light' : 'dark'
  const patched = await onDesktop.updateAccountSettings({ version: original.version, body: { set: { themeMode: next }, reset: [] } })
  ctx.check('the account takes the patch', patched.kind === 'ok' && patched.value.settings.themeMode === next, JSON.stringify(patched))
  if (patched.kind !== 'ok') return
  const { version } = patched.value
  ctx.check('the version moved', version !== original.version, `${original.version} → ${version}`)
  ctx.defer('alice\'s setting goes back as it was', async () => {
    const current = valueOf(await onMobile.getAccountSettings())
    const body: UpdateAccountSettings = wasSet ? { set: { themeMode: original.settings.themeMode }, reset: [] } : { set: {}, reset: ['themeMode'] }
    valueOf(await onMobile.updateAccountSettings({ version: current.version, body }))
  })

  ctx.step('the mobile client reads it')
  const mobileView = valueOf(await onMobile.getAccountSettings())
  ctx.check('mobile reads the desktop\'s setting', mobileView.settings.themeMode === next, JSON.stringify(mobileView.settings.themeMode))
  ctx.check('at the same version', mobileView.version === version)

  ctx.step('a patch against the version before the desktop\'s is refused')
  const stale = await onMobile.updateAccountSettings({ version: original.version, body: { set: { themeMode: 'system' }, reset: [] } })
  ctx.check('the stale patch answers 412 stale_version', stale.kind === 'problem' && stale.status === 412 && stale.code === 'stale_version', JSON.stringify(stale))
  const unchanged = valueOf(await onDesktop.getAccountSettings())
  ctx.check('the refused patch changed nothing', unchanged.settings.themeMode === next && unchanged.version === version)

  ctx.step('the mobile client adds a file to the agent profile; alice\'s host applies it at its next pull')
  const { host, owner } = await ownedRegisteredHost(ctx)
  const skill = `lab-skill-${randomBytes(3).toString('hex')}`
  const content = `# ${skill}\n\nA skill from alice's account, applied by the Lab.\n`
  const entry: AgentProfileFileEntry = { kind: 'file', provider: 'claude-code', path: `skills/${skill}/SKILL.md`, contentBase64: Buffer.from(content).toString('base64'), hash: createHash('sha256').update(content).digest('hex') }
  const key = agentProfileKeyOf(entry)
  const profile = valueOf(await onMobile.getAgentProfile())
  const added = statusOf(await onMobile.updateAgentProfile({ version: profile.version, body: { set: { [key]: entry }, reset: [] } }))
  ctx.check('the account takes the profile patch', added === 200, String(added))
  ctx.defer('the file leaves alice\'s profile', async () => {
    const current = valueOf(await onMobile.getAgentProfile())
    valueOf(await onMobile.updateAgentProfile({ version: current.version, body: { set: {}, reset: [key] } }))
  })
  ctx.check('the desktop reads the same profile entry', valueOf(await onDesktop.getAgentProfile()).entries[key]?.kind === 'file')

  const pulled = await ctx.until(() => owner.rpc('agentProfilePull').then(() => 'ok', (cause: unknown) => cause instanceof Error ? cause.message : String(cause)), (answer) => answer === 'ok', 20_000)
  ctx.check('the host pulls the profile with alice\'s delegation', pulled === 'ok', pulled)
  const hostHome = join(host.dataDir, 'home')
  const applied = join(hostHome, '.claude', 'skills', skill, 'SKILL.md')
  ctx.check('the file is in the host login\'s Claude home', existsSync(applied) && readFileSync(applied, 'utf8') === content, applied)
  const resolvedDataDir = realpathSync(host.dataDir)
  ctx.check('that home is inside the host\'s data directory', existsSync(applied) && realpathSync(applied).startsWith(`${resolvedDataDir}${sep}`), existsSync(applied) ? realpathSync(applied) : 'missing')
  ctx.check('the developer\'s own home did not get it', !existsSync(join(homedir(), '.claude', 'skills', skill)), join(homedir(), '.claude', 'skills', skill))
})

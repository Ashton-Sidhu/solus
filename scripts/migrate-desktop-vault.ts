import { app, safeStorage } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, constants, existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { vaultItemSourceSchema, vaultFieldValueSchema, vaultItemNameSchema } from '../packages/contracts/src/vault-items'
import { SecretStore, VaultManager, profileDirectory } from '../packages/server/vendor/agentic-vault/index'
import { binaryDigest, personalProfile, personalProfileSchema, profileFile } from '../packages/server/src/vault/personal-profile'

app.setName('solus')
app.dock?.hide()
process.umask(0o077)
const data = join(homedir(), 'Library', 'Application Support', 'solus')
const active = profileFile(data)
const pending = active + '.pending'
const directory = profileDirectory()
const sourceRow = z.object({
  id: z.string().uuid(), name: vaultItemNameSchema, source: vaultItemSourceSchema,
  field_names: z.string(), created_at: z.number().int(), updated_at: z.number().int(),
})
const values = z.object({ fields: z.array(vaultFieldValueSchema).min(1).max(32) })
let stage = 'preflight'

function originalItems() {
  const db = new DatabaseSync(join(homedir(), '.solus', 'solus.db'), { readOnly: true })
  try {
    const rows = sourceRow.array().min(1).max(100).parse(db.prepare(
      "SELECT id, name, source, field_names, created_at, updated_at FROM vault_items WHERE kind = 'saved' ORDER BY id",
    ).all())
    return rows.map(row => {
      const encrypted = readFileSync(join(data, 'vault-items', row.id + '.bin'))
      const { fields } = values.parse(JSON.parse(safeStorage.decryptString(encrypted)))
      if (!isDeepStrictEqual(fields.map(field => field.name), JSON.parse(row.field_names))) throw new Error('Field mismatch')
      return { id: row.id, name: row.name, fields, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at }
    })
  } finally {
    db.close()
  }
}

async function enroll(source: string, team: string, projectId?: string) {
  if (existsSync(directory) || !/^[A-Z0-9]{10}$/.test(team)) throw new Error('Check the destination and the signing team')
  const bin = join(data, 'agentic-vault-bin')
  mkdirSync(bin, { mode: 0o700, recursive: true })
  for (const name of ['av', 'av-iroh']) {
    const file = join(bin, name)
    if (!existsSync(file)) copyFileSync(join(source, name), file, constants.COPYFILE_EXCL)
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R', '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '" and identifier "' + name + '"', file], { stdio: 'ignore' })
  }
  const binary = join(bin, 'av')
  const unlock = randomBytes(32).toString('hex')
  const owner = randomBytes(32)
  const manager = new VaultManager({ directory, binary, passphrase: async () => Buffer.from(unlock) })
  const recovery = pending + '.initial'
  writeFileSync(recovery, safeStorage.encryptString(JSON.stringify({ unlock, owner: owner.toString('hex') })), { flag: 'wx', mode: 0o600 })
  await manager.initialize()
  await manager.createVault('personal')
  if (projectId) {
    await manager.permissions.bindProject('solus-codex', projectId, 'codex', 'personal')
    await manager.permissions.bindProject('solus-claude', projectId, 'claude-code', 'personal')
  }
  const code = (await manager.sync.code('personal')).split(':')[0]
  await manager.permissions.allowHost('personal', createHash('sha256').update(owner).digest('hex'))
  const config = personalProfileSchema.parse({ version: 1, code, unlock, owner: owner.toString('hex'),
    cliDigest: binaryDigest(binary), transportDigest: binaryDigest(join(bin, 'av-iroh')) })
  owner.fill(0)
  writeFileSync(pending, safeStorage.encryptString(JSON.stringify(config)), { flag: 'wx', mode: 0o600 })
  unlinkSync(recovery)
}

async function verify(store: SecretStore, records: ReturnType<typeof originalItems>) {
  const saved = await store.list()
  if (records.length !== saved.length) throw new Error('Unexpected item count')
  for (const record of records) {
    const item = saved.find(value => value.id === record.id)
    if (!item || item.name !== record.name || item.source !== record.source || item.createdAt !== record.createdAt ||
      item.updatedAt !== record.updatedAt || !isDeepStrictEqual(item.fieldNames, record.fields.map(field => field.name)) ||
      !isDeepStrictEqual(await store.fields(item), record.fields)) throw new Error('Verification failed')
  }
  if (!isDeepStrictEqual(originalItems(), records)) throw new Error('Source changed')
}

async function main() {
  if (process.platform !== 'darwin' || !safeStorage.isEncryptionAvailable() || app.getPath('userData') === data) throw new Error('Use a separate application directory')
  const [action, source, team, projectId] = process.argv.slice(process.argv.findIndex(arg => ['--copy', '--activate', '--verify'].includes(arg)))
  if (!['--copy', '--activate', '--verify'].includes(action)) throw new Error('Choose an operation')
  if ((action === '--verify') !== existsSync(active)) throw new Error('Check active profile')
  stage = 'read source'
  const records = originalItems()
  if (action === '--copy' && !existsSync(pending)) {
    stage = 'enroll'
    await enroll(resolve(source), team, projectId)
  }
  stage = 'open destination'
  const profile = personalProfile(data, safeStorage, action === '--verify' ? active : pending)
  const store = new SecretStore(directory, profile.code, profile.credential, vaultItemSourceSchema.options)
  try {
    await profile.manager.start()
    if ((await profile.manager.sync.peers()).length) throw new Error('Unexpected peer')
    stage = 'copy'
    if (action === '--copy' && !(await store.list()).length) await store.restore(records)
    stage = 'verify'
    await verify(store, records)
    if (projectId) {
      for (const provider of ['codex', 'claude-code']) {
        const client = await profile.manager.clientFor({ projectId, provider, cwd: directory })
        if ((await client.list()).length || (await client.permissions()).permissions?.length) throw new Error('Unexpected agent permission')
      }
    }
    if (action === '--activate') {
      stage = 'activate'
      linkSync(pending, active)
      unlinkSync(pending)
    }
    console.log('Verified', records.length, 'items and', records.reduce((sum, item) => sum + item.fields.length, 0), 'fields. Active:', existsSync(active))
  } finally {
    await profile.manager.shutdown()
  }
}

app.whenReady().then(main).then(() => app.exit(0), () => {
  console.error('Migration stopped during', stage)
  app.exit(1)
})

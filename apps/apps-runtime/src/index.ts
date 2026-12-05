import { readFile } from 'node:fs/promises'
import { APP_DEPLOYMENT_ENV, appAccessModeSchema, appKeySchema, appLinkSecretSchema, appVersionPushSchema, appVisitorRoleSchema } from '@solus/contracts/app-deployments'
import { parsePort } from '@solus/contracts/entrypoint'
import { randomBytes } from 'node:crypto'
import packageJson from '../../../package.json'
import { AppRuntime } from '@solus/server/apps/runtime/app-runtime'
import { listenRuntime } from '@solus/server/apps/runtime/runtime-http'
import { closeDbForShutdown } from '@solus/server/db'
import { createLogger, flushLogs } from '@solus/server/logger'


const log = createLogger('main', 'apps-runtime')

const DEFAULT_PORT = 8080
const DEFAULT_DATA_DIR = '/data'

async function takeHeldVersion(runtime: AppRuntime): Promise<void> {
  const file = process.env[APP_DEPLOYMENT_ENV.versionFile]
  if (!file) return
  const held = appVersionPushSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  const mode = appAccessModeSchema.parse(process.env[APP_DEPLOYMENT_ENV.access] ?? 'link')
  const linkSecret = process.env[APP_DEPLOYMENT_ENV.linkSecret]
  if (mode === 'link' && !linkSecret) throw new Error(`Set ${APP_DEPLOYMENT_ENV.linkSecret} to 43 characters of a-z, A-Z, 0-9, - and _, or set ${APP_DEPLOYMENT_ENV.access}=public.`)
  const receipt = await runtime.receiveVersion({
    ...held,
    access: { mode, role: appVisitorRoleSchema.parse(process.env[APP_DEPLOYMENT_ENV.role] ?? 'editor'), linkSecret: appLinkSecretSchema.parse(linkSecret ?? randomBytes(32).toString('base64url')) },
  })
  if (!receipt.active) throw new Error(`The version in this image did not start: ${receipt.error}`)
}

async function main(): Promise<void> {
  process.env.SOLUS_LOG_STDOUT ||= '1'
  process.env[APP_DEPLOYMENT_ENV.dataDir] ||= DEFAULT_DATA_DIR
  const portValue = process.env[APP_DEPLOYMENT_ENV.port]
  const port = portValue == null || portValue.trim() === '' ? DEFAULT_PORT : parsePort(portValue, APP_DEPLOYMENT_ENV.port)
  const keyValue = process.env[APP_DEPLOYMENT_ENV.appKey]
  const appKey = keyValue ? appKeySchema.parse(keyValue) : null
  delete process.env[APP_DEPLOYMENT_ENV.appKey]

  const solusUrl = process.env[APP_DEPLOYMENT_ENV.solusUrl]
  const runtime = new AppRuntime({ release: packageJson.version, solus: solusUrl && appKey ? { url: solusUrl, appKey } : null })
  await runtime.start()
  await takeHeldVersion(runtime)
  const { server, port: listening } = await listenRuntime({ runtime, appKey }, port)
  if (!appKey) log.warn('app_runtime_no_app_key', {})
  process.stdout.write(`solus-apps-runtime ${packageJson.version} listens on port ${listening}\n`)

  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    server.close()
    runtime.stop()
    closeDbForShutdown()
    flushLogs()
    process.exit(0)
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

main().catch((error) => {
  process.stderr.write(`solus-apps-runtime could not start: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})

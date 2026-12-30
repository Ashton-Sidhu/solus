import { createMcpHandler } from '@modelcontextprotocol/server'
import { actorFor } from '../admission/actor'
import { verifyAppToken, type AppGrant } from '../admission/auth'
import { appAccessChecks } from '../admission/app-sign-in'
import type { Principal } from '../admission/principal'
import { PERSONAL_HOST_REFUSAL_MESSAGE } from '../admission/doors'
import { machineKind } from '../host/machine-kind'
import { appToolServer, isRunToolToken, openToolChangeStream, runToolBindingFor, runToolServer, toolChangeSessionId } from '../execution/agents/tools/agent-tool-endpoint'
import { publicOrigin } from './mcp-oauth'

const runHandler = createMcpHandler(({ authInfo }) => runToolServer(authInfo ? runToolBindingFor(authInfo.token) : undefined), {
  responseMode: 'sse',
})

async function serveRunTools(request: Request, token: string): Promise<Response> {
  const sessionId = toolChangeSessionId(token)
  if (sessionId && request.method === 'GET') return openToolChangeStream(request, token)
  const response = await runHandler.fetch(request, { authInfo: { token, clientId: 'solus-run', scopes: [] } })
  if (sessionId) response.headers.set('mcp-session-id', sessionId)
  return response
}

function appPrincipal(app: AppGrant): Principal {
  const approver = app.approver
  if (approver.kind === 'owner') return { kind: 'owner', via: 'local', deviceId: app.deviceId, deviceLabel: app.deviceLabel, expiresAt: null }
  return {
    kind: 'org-member', userId: approver.userId, organizationId: approver.organizationId, organizationRole: approver.organizationRole,
    teamIds: approver.teamIds, hostKind: approver.hostKind, displayName: approver.displayName,
    deviceId: app.deviceId, deviceLabel: app.deviceLabel, expiresAt: Number.MAX_SAFE_INTEGER,
  }
}

async function appRefusal(app: AppGrant): Promise<string | null> {
  const checks = appAccessChecks()
  const denied = checks.appDenial(app.appId, app.approver)
  if (denied) return denied
  if (app.approver.kind === 'member' && machineKind() !== 'cloud') return PERSONAL_HOST_REFUSAL_MESSAGE
  if (app.approver.kind === 'member' && !await checks.memberHasAccess(app.approver)) return 'The person who approved this app no longer has access to this host.'
  return null
}

const appHandler = createMcpHandler(({ authInfo, requestInfo }) => {
  const app = authInfo ? verifyAppToken(authInfo.token) : null
  if (!app) throw new Error('This app is not signed in.')
  return appToolServer({ grantId: app.deviceId, access: app.access, actor: actorFor(appPrincipal(app)), signal: requestInfo?.signal ?? new AbortController().signal })
}, { responseMode: 'sse' })

function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')
  return match?.[1] ?? null
}

export interface ServeMcpOptions {
  appsSignIn: boolean
}

export async function serveMcp(request: Request, options: ServeMcpOptions = { appsSignIn: false }): Promise<Response> {
  if (request.headers.has('origin')) return Response.json({ error: 'forbidden' }, { status: 403 })
  const token = bearerToken(request)
  if (token && isRunToolToken(token)) return serveRunTools(request, token)
  const app = token && options.appsSignIn ? verifyAppToken(token) : null
  if (!token || !app) {
    const challenge = options.appsSignIn ? `Bearer resource_metadata="${publicOrigin(request)}/.well-known/oauth-protected-resource/mcp"` : 'Bearer'
    return Response.json({ error: 'unauthorized' }, { status: 401, headers: { 'WWW-Authenticate': challenge } })
  }
  const refusal = await appRefusal(app)
  if (refusal) return Response.json({ error: 'forbidden', error_description: refusal }, { status: 403 })
  return appHandler.fetch(request, { authInfo: { token, clientId: app.deviceId, scopes: [app.access] } })
}

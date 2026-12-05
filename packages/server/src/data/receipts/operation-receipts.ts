import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { WEBHOOK_DELIVERY_ID_TTL_MS, WEBHOOK_REPLAY_KEY_TTL_MS } from '@solus/contracts/webhooks'
import { getDatabase, type Db } from '../../db/database'
import { operationReceipts } from './schema'


interface ReceiptIdentity {
  scope: string
  namespace: string
  key: string
}

interface ReceiptClaim extends ReceiptIdentity {
  requestHash: string | null
  resultId: string | null
  expiresAt: number | null
}

function identityIs(identity: ReceiptIdentity) {
  return sql`scope = ${identity.scope} AND namespace = ${identity.namespace} AND key = ${identity.key}`
}

async function claim(db: Db, receipt: ReceiptClaim, now: number): Promise<boolean> {
  const rows = await db.all(sql`
    INSERT INTO ${operationReceipts} (scope, namespace, key, request_hash, result_id, expires_at)
    VALUES (${receipt.scope}, ${receipt.namespace}, ${receipt.key}, ${receipt.requestHash}, ${receipt.resultId}, ${receipt.expiresAt})
    ON CONFLICT (scope, namespace, key) DO UPDATE
      SET request_hash = excluded.request_hash, result_id = excluded.result_id, expires_at = excluded.expires_at
      WHERE ${operationReceipts}.expires_at IS NOT NULL AND ${operationReceipts}.expires_at <= ${now}
    RETURNING key
  `)
  return rows.length > 0
}


export type ApiCreateKind = 'issue' | 'work' | 'comment'

export const API_CREATE_TTL_MS = 24 * 60 * 60 * 1000

function apiCreateIdentity(authority: string, kind: ApiCreateKind, retryKey: string): ReceiptIdentity {
  return { scope: authority, namespace: `api-create-${kind}`, key: retryKey }
}

const apiCreateReceiptSchema = z.object({ request_hash: z.string(), result_id: z.string().nullable() })

export type ApiCreateClaim =
  | { outcome: 'claimed' }
  | { outcome: 'duplicate'; resultId: string }
  | { outcome: 'incomplete' }
  | { outcome: 'different-input' }

export async function claimApiCreate(db: Db, authority: string, kind: ApiCreateKind, retryKey: string, requestHash: string, now: number): Promise<ApiCreateClaim> {
  const identity = apiCreateIdentity(authority, kind, retryKey)
  if (await claim(db, { ...identity, requestHash, resultId: null, expiresAt: now + API_CREATE_TTL_MS }, now)) return { outcome: 'claimed' }
  const receipt = apiCreateReceiptSchema.parse(await db.get(sql`SELECT request_hash, result_id FROM ${operationReceipts} WHERE ${identityIs(identity)}`))
  if (receipt.request_hash !== requestHash) return { outcome: 'different-input' }
  return receipt.result_id ? { outcome: 'duplicate', resultId: receipt.result_id } : { outcome: 'incomplete' }
}

export async function completeApiCreate(db: Db, authority: string, kind: ApiCreateKind, retryKey: string, resultId: string): Promise<void> {
  await db.run(sql`UPDATE ${operationReceipts} SET result_id = ${resultId} WHERE ${identityIs(apiCreateIdentity(authority, kind, retryKey))}`)
}


const APPLIED_OPERATION = { scope: 'courier-owner', namespace: 'applied-operation' } as const

export async function claimAppliedOperation(db: Db, opId: string, resourceId: string): Promise<boolean> {
  return claim(db, { ...APPLIED_OPERATION, key: opId, requestHash: null, resultId: resourceId, expiresAt: null }, Date.now())
}


export type WebhookReceiptKind = 'delivery' | 'replay'

const WEBHOOK_NAMESPACES = {
  delivery: { namespace: 'webhook-delivery', ttlMs: WEBHOOK_DELIVERY_ID_TTL_MS },
  replay: { namespace: 'webhook-replay', ttlMs: WEBHOOK_REPLAY_KEY_TTL_MS },
} as const

export async function claimWebhookKey(db: Db, webhookId: string, kind: WebhookReceiptKind, key: string, now: number): Promise<boolean> {
  const { namespace, ttlMs } = WEBHOOK_NAMESPACES[kind]
  return claim(db, { scope: webhookId, namespace, key, requestHash: null, resultId: null, expiresAt: now + ttlMs }, now)
}

export async function deleteWebhookReceipts(db: Db, webhookId: string): Promise<void> {
  await db.run(sql`
    DELETE FROM ${operationReceipts}
    WHERE scope = ${webhookId} AND namespace IN (${WEBHOOK_NAMESPACES.delivery.namespace}, ${WEBHOOK_NAMESPACES.replay.namespace})
  `)
}


const ASSET_PUBLICATION_NAMESPACE = 'asset-publication'

function assetPublicationIdentity(assetId: string, provider: string, targetKey: string): ReceiptIdentity {
  return { scope: `${provider}:${targetKey}`, namespace: ASSET_PUBLICATION_NAMESPACE, key: assetId }
}

export async function publishedAssetUrl(assetId: string, provider: string, targetKey: string, db: Db = getDatabase()): Promise<string | null> {
  const row = z.object({ result_id: z.string() }).nullish().parse(await db.get(sql`
    SELECT result_id FROM ${operationReceipts} WHERE ${identityIs(assetPublicationIdentity(assetId, provider, targetKey))}
  `))
  return row?.result_id ?? null
}

export async function recordAssetPublication(assetId: string, provider: string, targetKey: string, remoteUrl: string, db: Db = getDatabase()): Promise<void> {
  const identity = assetPublicationIdentity(assetId, provider, targetKey)
  await db.run(sql`
    INSERT INTO ${operationReceipts} (scope, namespace, key, request_hash, result_id, expires_at)
    VALUES (${identity.scope}, ${identity.namespace}, ${identity.key}, NULL, ${remoteUrl}, NULL)
    ON CONFLICT (scope, namespace, key) DO UPDATE SET result_id = excluded.result_id
  `)
}


export const RECEIPT_SWEEP_BATCH = 1000

export async function sweepExpiredReceipts(now: number, db: Db = getDatabase()): Promise<number> {
  const result = await db.run(sql`
    DELETE FROM ${operationReceipts} WHERE (scope, namespace, key) IN (
      SELECT scope, namespace, key FROM ${operationReceipts}
      WHERE expires_at IS NOT NULL AND expires_at <= ${now}
      ORDER BY expires_at, scope, namespace, key
      LIMIT ${RECEIPT_SWEEP_BATCH}
    )
  `)
  return result.changes
}

import { z } from 'zod'
import type { CatalogCategoryId } from '@solus/contracts/integration-types'
import { vendorJson, type SolusServerDefinition, type SolusServerTool, type SolusToolContext } from './solus-server'


const GOOGLE_SIGN_IN_PARAMS = { access_type: 'offline', prompt: 'select_account consent' }

const IDENTITY_SCOPES = ['openid', 'email'] as const

const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo'

const userinfoSchema = z.object({ email: z.string() })

export interface GoogleProductSpec {
  id: string
  name: string
  description: string
  domain: string
  icon: string
  categories: CatalogCategoryId[]
  hosts: string[]
  scopes: readonly string[]
  tools: SolusServerTool[]
}

export class GoogleSolusServer implements SolusServerDefinition {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly domain: string
  readonly icon: string
  readonly categories: CatalogCategoryId[]
  readonly hosts: string[]
  readonly auth: SolusServerDefinition['auth']
  readonly tools: SolusServerTool[]

  constructor(spec: GoogleProductSpec) {
    this.id = spec.id
    this.name = spec.name
    this.description = spec.description
    this.domain = spec.domain
    this.icon = spec.icon
    this.categories = spec.categories
    this.hosts = [...spec.hosts, new URL(USERINFO).hostname]
    this.auth = {
      discover: 'https://accounts.google.com/.well-known/openid-configuration',
      sign: { scopes: [...IDENTITY_SCOPES, ...spec.scopes], params: GOOGLE_SIGN_IN_PARAMS },
      sendsResource: false,
      firstParty: 'google',
    }
    this.tools = spec.tools
  }

  async identify({ fetch }: SolusToolContext): Promise<string | null> {
    const user = userinfoSchema.safeParse(await vendorJson(await fetch(USERINFO)))
    return user.success ? user.data.email : null
  }
}

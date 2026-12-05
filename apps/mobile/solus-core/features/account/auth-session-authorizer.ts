import type { BrowserAuthorization, BrowserAuthorizer } from '@solus/client-core/oauth-session'


export const MOBILE_REDIRECT_URI = 'solus://auth/callback'

export type AuthSessionResult = { type: 'success'; url: string } | { type: string }

export interface AuthSessionBrowser {
  openAuthSession(url: string, redirectUri: string): Promise<AuthSessionResult>
  dismissAuthSession(): void
}

export function callbackOf(result: AuthSessionResult): URL | null {
  if (result.type !== 'success' || !('url' in result)) return null
  if (!result.url.startsWith(`${MOBILE_REDIRECT_URI}?`)) return null
  try {
    return new URL(result.url)
  } catch {
    return null
  }
}

export function authSessionAuthorizer(browser: AuthSessionBrowser): BrowserAuthorizer {
  return {
    async start(): Promise<BrowserAuthorization> {
      let isCancelled = false
      return {
        redirectUri: MOBILE_REDIRECT_URI,
        async complete(authorizeUrl) {
          if (isCancelled) return null
          const result = await browser.openAuthSession(authorizeUrl.toString(), MOBILE_REDIRECT_URI)
          return isCancelled ? null : callbackOf(result)
        },
        cancel() {
          isCancelled = true
          browser.dismissAuthSession()
        },
      }
    },
  }
}

import { describe, expect, test } from 'bun:test'
import { GOOGLE_WORKSPACE_HOSTS, googleWorkspaceUrl } from '@solus/contracts/integrations/google-workspace'
import { serverIconUrl } from '../../../packages/workspace-ui/src/components/settings/lib/integration-labels'
import { serverIconUrl as mobileServerIconUrl } from '../../../apps/mobile/solus-core/features/settings/integrations'

// Every Workspace server is on `googleapis.com`, so a logo service by host shows one generic "G" for all of them.
describe('the logo of a Google Workspace server', () => {
  test('each product shows its own logo, on desktop, web, and mobile', () => {
    const logos = GOOGLE_WORKSPACE_HOSTS.map((host) => serverIconUrl(googleWorkspaceUrl(host)))
    expect(new Set(logos).size).toBe(GOOGLE_WORKSPACE_HOSTS.length)
    for (const logo of logos) expect(logo).toStartWith('https://ssl.gstatic.com/images/branding/product/')
    expect(GOOGLE_WORKSPACE_HOSTS.map((host) => mobileServerIconUrl(googleWorkspaceUrl(host)))).toEqual(logos)
  })

  test('any other server keeps the logo service', () => {
    expect(serverIconUrl('https://mcp.linear.app/mcp')).toBe('https://integrations.sh/logo/mcp.linear.app')
    expect(mobileServerIconUrl('https://mcp.linear.app/mcp')).toBe('https://integrations.sh/logo/mcp.linear.app')
  })
})

import type { HostCapabilities } from '@solus/contracts/types'
import { hostDisplayName } from '../../platform/host-display-name'
import { appVersion } from '../../platform/paths'
import type { SolusServer } from '../server'
import { browserRecordingEncoderHost } from '../../browser/surface-driver'
import type { Principal } from '../../admission/principal'
import type { ProbedHostCapabilities } from './setup-handlers'

/** Advertise only handlers this host actually registered, plus what `probe`
 * learns about the machine for this caller. A guest learns nothing that names
 * the machine. */
export function registerCapabilityHandlers(
  server: SolusServer,
  probe: (principal: Principal) => Promise<ProbedHostCapabilities>,
): void {
  server.register('serverGetCapabilities', async (_args, ctx): Promise<HostCapabilities> => {
    const probed = await probe(ctx.principal)

    const capabilities: HostCapabilities = {
      ...probed,
      // The running build's version, for the client's per-host skew notice.
      version: appVersion(),
      // The machine's own name. A client saved this host under whatever it could
      // derive at pairing time; this is the host correcting that record.
      name: hostDisplayName(),
      sessionDirectoryOpen: server.hasHandler('sessionDirectoryOpen') && server.hasHandler('solusApiRequest'),
      sessionShell: server.hasHandler('sessionShellOpen') && server.hasHandler('solusApiRequest'),
      sessionWorkspace: ctx.principal.kind !== 'guest' && server.hasHandler('sessionWorkspace'),
      sessionComposer: { sideChatCommands: false },
      stopSessionTurn: server.hasHandler('stopSessionTurn'),
      gitBranchPage: server.hasHandler('gitBranchPage'),
      linkedSessions: ctx.principal.kind !== 'guest' && server.hasHandler('linkedSessions'),
      attachUpload: server.hasHandler('attachUpload'),
      attachStreamUpload: server.hasHandler('attachUploadToken'),
      assetUrls: server.hasHandler('assetCreateUrl'),
      githubMediaUrls: server.hasHandler('prMediaUrl'),
      skillsInstall: server.hasHandler('skillsInstall'),
      skillsSearch: server.hasHandler('skillsSearch'),
      skillsFromSource: server.hasHandler('skillsFromSource'),
      skillsManage: server.hasHandler('skillsList') && server.hasHandler('skillsRemove'),
      checkoutStatus: server.hasHandler('gitRepositoryStatus'),
      voiceModel: server.hasHandler('voiceModelStatus'),
      hostLoad: server.hasHandler('hostLoadWatch'),
      voiceStreaming: server.hasHandler('voiceStreamStart'),
      automations: server.hasHandler('automationList'),
      codeIntel: server.hasHandler('codeIntelStatus'),
      githubProvider: server.hasHandler('providerStatus'),
      browser: server.hasHandler('browserListPages'),
      // An encoder host exists only where a Chromium can record. Whether it
      // records H.264 is known when the encoder page opens, and says so there.
      browserRecording: server.hasHandler('browserRecordingStart') && browserRecordingEncoderHost() !== null,
      hostUpdates: server.hasHandler('hostUpdateStatus'),
      modelProfiles: server.hasHandler('modelProfilesStatus'),
      atlassianProvider: server.hasHandler('atlassianStatus'),
    }
    if (ctx.principal.kind === 'guest') {
      delete capabilities.name
    }
    return capabilities
  })
}

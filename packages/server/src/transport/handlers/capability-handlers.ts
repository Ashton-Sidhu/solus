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
      sessionListControls: true,
      sessionDirectoryOpen: server.hasHandler('sessionDirectoryOpen') && server.hasHandler('solusApiRequest'),
      sessionShell: server.hasHandler('sessionShellOpen') && server.hasHandler('solusApiRequest'),
      sessionComposer: { providerSwitch: server.hasHandler('switchSessionAgent'), sideChatCommands: false },
      attachUpload: server.hasHandler('attachUpload'),
      attachStreamUpload: server.hasHandler('attachUploadToken'),
      // Not a handler: this build reads image refs off a prompt. An older host
      // omits the field, and its clients keep sending the bytes inline.
      promptImageRefs: server.hasHandler('attachUpload'),
      // Not a handler: this build names a new session at its first init.
      namesNewSessions: true,
      assetUrls: server.hasHandler('assetCreateUrl'),
      githubMediaUrls: server.hasHandler('prMediaUrl'),
      skillsInstall: server.hasHandler('skillsInstall'),
      skillsSearch: server.hasHandler('skillsSearch'),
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

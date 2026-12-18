export const settingsSectionLoaders = {
  'source-control': () => import('../SettingsTabSourceControl.svelte'),
  'general': () => import('../SettingsTabGeneral.svelte'),
  'chat': () => import('../SettingsTabChat.svelte'),
  'sessions': () => import('../SettingsTabSessions.svelte'),
  'account': () => import('../SettingsTabAccount.svelte'),
  'agent-profile': () => import('../SettingsTabAgentProfile.svelte'),
  'organization': () => import('../SettingsTabOrganization.svelte'),
  'services': () => import('../SettingsTabServices.svelte'),
  'policy': () => import('../policy/PolicyPage.svelte'),
  'host': () => import('../SettingsTabHost.svelte'),
  'appearance': () => import('../SettingsTabAppearance.svelte'),
  'notifications': () => import('../SettingsTabNotifications.svelte'),
  'review': () => import('../SettingsTabReview.svelte'),
  'voice': () => import('../SettingsTabVoice.svelte'),
  'voiceDictionary': () => import('../VoiceDictionaryField.svelte'),
  'analytics': () => import('../AnalyticsSettings.svelte'),
  'telemetry': () => import('../SettingsTabTelemetry.svelte'),
  'experimental': () => import('../SettingsTabExperimental.svelte'),
  'providers': () => import('../SettingsTabProviders.svelte'),
  'usage': () => import('../usage/SettingsTabUsage.svelte'),
  'api-access': () => import('../../connections/ConnectionsPanel.svelte'),
  'sharing': () => import('../../connections/SharingAccessPage.svelte'),
  'cloud': () => import('../../connections/SolusCloudPage.svelte'),
  'tools': () => import('../SettingsTabTools.svelte'),
  'integrations': () => import('../IntegrationAccounts.svelte'),
  'mcp': () => import('../SettingsTabMcpScope.svelte'),
  'skills': () => import('../SettingsTabSkills.svelte'),
  'devices': () => import('../../devices/DeviceSettings.svelte'),
  'webhooks': () => import('../../webhooks/SettingsTabWebhooks.svelte'),
  'vault': () => import('../../vault/SettingsTabVault.svelte'),
  'keybindings': () => import('../SettingsTabKeybindings.svelte'),
  projects: () => import('../SettingsTabProviders.svelte'),
}

type SettingsSectionName = keyof typeof settingsSectionLoaders
type SettingsSectionModule<Name extends SettingsSectionName> = Awaited<ReturnType<(typeof settingsSectionLoaders)[Name]>>

const loadedSections = new Map<SettingsSectionName, SettingsSectionModule<SettingsSectionName>>()

export function settingsSection<Name extends SettingsSectionName>(
  name: Name,
): SettingsSectionModule<Name> | Promise<SettingsSectionModule<Name>> {
  const loaded = loadedSections.get(name)
  if (loaded) {
    return loaded as SettingsSectionModule<Name>
  }
  return settingsSectionLoaders[name]().then((module) => {
    loadedSections.set(name, module)
    return module as SettingsSectionModule<Name>
  })
}

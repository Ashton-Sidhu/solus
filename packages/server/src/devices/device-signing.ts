export function explainSigningFailure(log: string): string | null {
  if (/requires a development team/i.test(log)) return 'The build needs a signing team. Choose one in the build profile under Signing team.'
  if (/No Accounts|No account for team|verify that your accounts have valid credentials/i.test(log)) return 'Xcode is not signed in to your Apple account. Add it in Xcode → Settings → Accounts, then build again.'
  if (/has no devices from which to generate a provisioning profile/i.test(log)) return 'Your team has no devices yet. Connect and pair your iPhone or iPad, then build again.'
  const entitlement = /doesn't match the entitlements file's value for the (\S+) entitlement/i.exec(log)
  if (entitlement) return `The app asks for the ${entitlement[1]} entitlement, but your team's provisioning profile does not give it. In Xcode, open Signing & Capabilities for each target and add the capability (for App Groups, tick the group), or set it on the App ID at developer.apple.com, then build again.`
  if (/No signing certificate|No profiles for/i.test(log)) return 'This Mac has no development certificate or profile for the app. Add your Apple account in Xcode → Settings → Accounts, and keep -allowProvisioningUpdates in the command.'
  return null
}

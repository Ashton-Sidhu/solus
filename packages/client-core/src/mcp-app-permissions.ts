import type { McpAppPermission, McpAppPermissions } from '@solus/contracts/mcp-apps'


const POLICY_FEATURES = {
  camera: 'camera',
  microphone: 'microphone',
  geolocation: 'geolocation',
  clipboardWrite: 'clipboard-write',
} satisfies Record<McpAppPermission, string>

const ACTIONS = {
  camera: { verb: 'use', object: 'the camera' },
  microphone: { verb: 'use', object: 'the microphone' },
  geolocation: { verb: 'use', object: 'your location' },
  clipboardWrite: { verb: 'write to', object: 'the clipboard' },
} satisfies Record<McpAppPermission, { verb: string; object: string }>

export function mcpAppPermissionRequest(requested: McpAppPermissions | undefined, supported: readonly McpAppPermission[]): McpAppPermission[] {
  return supported.filter((permission) => requested?.[permission])
}

export function mcpAppAllowAttribute(granted: readonly McpAppPermission[]): string {
  return granted.map((permission) => POLICY_FEATURES[permission]).join('; ')
}

export function mcpAppGrantedPermissions(granted: readonly McpAppPermission[]): McpAppPermissions {
  return Object.fromEntries(granted.map((permission) => [permission, {}]))
}

function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

export function mcpAppPermissionAction(permissions: readonly McpAppPermission[]): string {
  const objectsByVerb = new Map<string, string[]>()
  for (const permission of permissions) {
    const { verb, object } = ACTIONS[permission]
    objectsByVerb.set(verb, [...(objectsByVerb.get(verb) ?? []), object])
  }
  const clauses = [...objectsByVerb].map(([verb, objects]) => `${verb} ${listed(objects)}`)
  const hasListInClause = [...objectsByVerb.values()].some((objects) => objects.length > 1)
  return clauses.length > 1 && hasListInClause ? `${clauses.slice(0, -1).join(', ')}, and ${clauses.at(-1)}` : listed(clauses)
}

export function mcpAppPermissionPrompt(title: string, permissions: readonly McpAppPermission[]) {
  return {
    title: `Allow ${title} to ${mcpAppPermissionAction(permissions)}?`,
    detail: 'The app reloads with this access. Your browser or system may ask you again.',
  }
}

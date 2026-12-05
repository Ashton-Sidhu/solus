export const CHAT_ROOT_NAME = 'solus-chats'

export const NEW_CHAT_DIRECTORY = 'solus:new-chat'

const CHAT_ID = /^[A-Za-z0-9_-]+$/

export function placeOfFolder(workingDirectory: string | null | undefined): 'chat' | 'project' {
  return isChat(workingDirectory) ? 'chat' : 'project'
}

export function isChat(workingDirectory: string | null | undefined): boolean {
  if (!workingDirectory) return false
  if (workingDirectory === NEW_CHAT_DIRECTORY) return true
  const segments = workingDirectory.replace(/[\\/]+$/, '').split(/[\\/]/)
  const last = segments.at(-1) ?? ''
  if (last === CHAT_ROOT_NAME) return true
  return segments.at(-2) === CHAT_ROOT_NAME && CHAT_ID.test(last)
}

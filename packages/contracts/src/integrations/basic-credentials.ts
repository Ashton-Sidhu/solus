
export function basicUsernameError(username: string): string | null {
  if (!username) return 'Enter a user name.'
  if (username.includes(':')) return 'A user name cannot contain a colon.'
  return null
}

export function basicCredentials(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

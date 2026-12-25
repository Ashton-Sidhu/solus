

export function fileName(path: string): string {
  return path.split('/').pop() ?? path
}

export function dirName(path: string): string {
  const i = path.lastIndexOf('/')
  return i > 0 ? path.slice(0, i + 1) : ''
}

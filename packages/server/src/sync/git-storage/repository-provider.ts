export interface RepositoryProvider {
  readonly storageScope: string
  remote(repository: string, access: 'read' | 'write'): Promise<{ url: string; token?: string }>
  readFile(repository: string, commit: string, path: string): Promise<string>
  remove(repository: string): Promise<void>
}

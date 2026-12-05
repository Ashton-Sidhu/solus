import { GITHUB_CONNECTION_REQUIRED_CODE } from '@solus/contracts/providers'

export class GithubConnectionRequiredError extends Error {
  readonly code = GITHUB_CONNECTION_REQUIRED_CODE

  constructor() {
    super('GitHub is not connected to your Solus account, so this host cannot clone the repository. Connect GitHub, then send again.')
    this.name = 'GithubConnectionRequiredError'
  }
}

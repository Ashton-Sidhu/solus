const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

module.exports = async function sign(options) {
  const { sign: signApplication } = await import('@electron/osx-sign')
  await signApplication({ ...options, batchCodesignCalls: true })
  for (const name of ['av', 'av-iroh']) {
    const file = join(options.app, 'Contents', 'Resources', 'agentic-vault', name)
    const team = process.env.APPLE_TEAM_ID
    const requirement = team ? ['-R', '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"'] : []
    execFileSync('codesign', ['--verify', '--strict', ...requirement, file], { stdio: 'inherit' })
  }
}

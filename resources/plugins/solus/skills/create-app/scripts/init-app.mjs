import { cp, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const examples = ['repository-browser', 'daily-digest', 'incident-inbox', 'release-lookup']

export async function initApp(directory, { install = true, example } = {}) {
  if (example && !examples.includes(example)) throw new Error('Choose an example: ' + examples.join(', '))
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required.')
  const projectDirectory = resolve(directory)
  await mkdir(projectDirectory)
  const skillDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const starter = resolve(skillDirectory, 'assets/starter')
  await cp(starter, projectDirectory, { recursive: true })
  if (example) await cp(resolve(skillDirectory, 'examples', example), projectDirectory, { recursive: true })
  const shared = resolve(skillDirectory, '../visual-artifacts')
  await mkdir(resolve(projectDirectory, '.artifact'))
  await cp(resolve(shared, 'scripts/bundle-artifact.mjs'), resolve(projectDirectory, '.artifact/bundle-artifact.mjs'))
  for (const name of ['solus-app.ts', 'solus-app-backend.ts', 'assets.d.ts']) {
    await cp(resolve(shared, 'assets/react/src', name), resolve(projectDirectory, 'sdk', name))
  }
  await writeFile(resolve(projectDirectory, '.gitignore'), 'node_modules/\nbundle.html\ndist/\n')
  if (install) {
    execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: projectDirectory, stdio: 'inherit' })
  }
  return projectDirectory
}


if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'no-install': { type: 'boolean' }, example: { type: 'string' } },
    })
    if (positionals.length !== 1) throw new Error('Usage: node init-app.mjs <new-directory> [--no-install] [--example name]')
    const directory = await initApp(positionals[0], { install: !values['no-install'], example: values.example })
    console.log(`App source: ${directory}`)
    console.log('Export the app Layer from index.ts. Run npm run check before deployment.')
  } catch (error) {
    console.error(`App setup failed: ${error.message}`)
    process.exitCode = 1
  }
}

const DESKTOP_COMMANDS = new Set(['pair', 'connect', 'policy', 'host'])

export function isDesktopCli(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SOLUS_DESKTOP_CLI === '1'
}

export function desktopRefusal(command: string): string | null {
  if (DESKTOP_COMMANDS.has(command)) return null
  return `\`solus ${command}\` manages a standalone Solus server. This \`solus\` comes with the desktop app, whose server is the app itself; it runs \`solus pair\` and \`solus policy\`. To run a standalone server, install it with the install script in the README: https://github.com/Ashton-Sidhu/solus#readme`
}

export const DESKTOP_USAGE = `Usage (the solus command of the desktop app):
  solus pair
  solus host pair <url> (--code CODE | --code-file PATH) [--label NAME]
  solus host add-ssh <user@host> [--identity-file PATH] [--fix-key-permissions] [--json]
  solus host name [NAME | --reset] [--data-dir PATH]
  solus host list [--json]
  solus host remove <installation-id>
  solus policy check FILE
  solus policy show
  solus --version
  solus --help`

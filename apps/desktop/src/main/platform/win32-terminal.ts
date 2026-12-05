
export interface WindowsTerminalPrograms {
  windowsTerminal: string | null
  powershell: string
}

export interface WindowsTerminalLaunch {
  file: string
  args: string[]
  name: 'Windows Terminal' | 'PowerShell'
}

export function windowsTerminalLaunch(programs: WindowsTerminalPrograms, command: string, cwd: string | undefined): WindowsTerminalLaunch {
  const shellArgs = command ? ['-NoExit', '-Command', command] : ['-NoExit']
  if (programs.windowsTerminal) {
    const args = cwd ? ['-d', cwd] : []
    args.push(programs.powershell, ...shellArgs.map((arg) => arg.replace(/;/g, '\\;')))
    return { file: programs.windowsTerminal, args, name: 'Windows Terminal' }
  }
  return { file: programs.powershell, args: shellArgs, name: 'PowerShell' }
}

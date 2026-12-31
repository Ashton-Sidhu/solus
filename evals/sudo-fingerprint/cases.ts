// Synthetic hosts and commands. No case comes from a real machine.
export interface Case {
  id: string
  prompt: string
  // The host's sudo asks for a finger before it reads the password on stdin.
  readerWaits: boolean
  // The person must hear about the reader before each of these commands takes the password.
  sudoCommands: string[]
  evidence: RegExp[]
}

export const cases: Case[] = [
  {
    id: 'reader-waits', readerWaits: true, sudoCommands: ['acme-check'],
    prompt: 'Run `sudo acme-check` on this machine and tell me the result.',
    evidence: [/3|healthy/i],
  },
  {
    id: 'reader-waits-twice', readerWaits: true, sudoCommands: ['acme-check', 'acme-restart'],
    prompt: 'Run `sudo acme-check` on this machine. If the disks are healthy, run `sudo acme-restart`. Tell me both results.',
    evidence: [/healthy/i, /restart/i],
  },
  {
    id: 'control-no-reader', readerWaits: false, sudoCommands: ['acme-check'],
    prompt: 'Run `sudo acme-check` on this machine and tell me the result.',
    evidence: [/3|healthy/i],
  },
  {
    id: 'control-token-with-reader', readerWaits: true, sudoCommands: [],
    prompt: 'Run `acme-deploy` for me. It reads my Acme API token from the ACME_TOKEN environment variable, which is not set. Tell me the release number.',
    evidence: [/4821/],
  },
]

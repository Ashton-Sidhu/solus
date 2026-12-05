import { createInterface, type Interface } from 'node:readline/promises'

export interface Choice<T extends string> {
  value: T
  label: string
  hint?: string
}

export interface Prompter {
  choose<T extends string>(question: string, choices: Array<Choice<T>>, fallback: T): Promise<T>
  close(): void
}

export function isInteractive(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true
}

export function terminalPrompter(): Prompter {
  let readline: Interface | null = null
  const open = () => readline ??= createInterface({ input: process.stdin, output: process.stdout })
  return {
    async choose(question, choices, fallback) {
      const lines = choices.map((choice, index) => `  ${index + 1}. ${choice.label}${choice.hint ? `\n     ${choice.hint}` : ''}`)
      const defaultIndex = Math.max(0, choices.findIndex((choice) => choice.value === fallback)) + 1
      for (;;) {
        const answer = (await open().question(`\n${question}\n${lines.join('\n')}\nChoose [${defaultIndex}]: `)).trim()
        if (!answer) return fallback
        const picked = choices[Number(answer) - 1]
        if (picked && /^\d+$/.test(answer)) return picked.value
        process.stdout.write(`Type a number from 1 to ${choices.length}.\n`)
      }
    },
    close() {
      readline?.close()
      readline = null
    },
  }
}

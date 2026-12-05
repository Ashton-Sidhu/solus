import { SvelteMap } from 'svelte/reactivity'
import type { EnvironmentView } from '@solus/client-core/environment-view'

export class EnvironmentViewChoices {
  private readonly choices = new SvelteMap<string, EnvironmentView>()

  chosenFor(serverId: string, sessionKey: string): EnvironmentView | undefined {
    return this.choices.get(choiceKey(serverId, sessionKey))
  }

  choose(serverId: string, sessionKey: string, view: EnvironmentView): void {
    this.choices.set(choiceKey(serverId, sessionKey), view)
  }
}

function choiceKey(serverId: string, sessionKey: string): string {
  return `${serverId}\u0000${sessionKey}`
}

export const environmentViewChoices = new EnvironmentViewChoices()

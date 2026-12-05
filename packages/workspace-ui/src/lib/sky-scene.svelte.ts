import { onMount } from 'svelte'
import { messageTimestampClock } from './shared-clock'
import { chosenSkyScene, type SkySceneChoice } from './sky-scene'

export function useSkyScene(choice: () => SkySceneChoice) {
  let now = $state(Date.now())
  onMount(() =>
    messageTimestampClock.subscribe((value) => {
      now = value
    }),
  )
  const scene = $derived(chosenSkyScene(choice(), new Date(now)))
  return {
    get current() {
      return scene
    },
  }
}

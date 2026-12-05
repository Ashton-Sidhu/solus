export const SKY_SCENES = ['dawn', 'day', 'dusk', 'night'] as const
export type SkyScene = (typeof SKY_SCENES)[number]

export const SKY_SCENE_CHOICES = ['auto', ...SKY_SCENES] as const
export type SkySceneChoice = (typeof SKY_SCENE_CHOICES)[number]

const SCENE_STARTS: readonly { scene: SkyScene; hour: number }[] = [
  { scene: 'dawn', hour: 5 },
  { scene: 'day', hour: 9 },
  { scene: 'dusk', hour: 17 },
  { scene: 'night', hour: 21 },
]

export function skySceneAt(time: Date): SkyScene {
  const hour = time.getHours()
  let current: SkyScene = 'night'
  for (const start of SCENE_STARTS) {
    if (start.hour <= hour) current = start.scene
  }
  return current
}

export function chosenSkyScene(choice: SkySceneChoice, time: Date): SkyScene {
  return choice === 'auto' ? skySceneAt(time) : choice
}

export function isDarkSkyScene(scene: SkyScene): boolean {
  return scene === 'dusk' || scene === 'night'
}

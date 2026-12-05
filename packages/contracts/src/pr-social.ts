export type PrReactionContent =
  'THUMBS_UP' | 'THUMBS_DOWN' | 'LAUGH' | 'HOORAY' | 'CONFUSED' | 'HEART' | 'ROCKET' | 'EYES'
export interface PrReaction {
  content: PrReactionContent
  count: number
  viewerHasReacted: boolean
  actors: string[]
}
export interface PrReactions {
  viewerCanReact: boolean
  groups: PrReaction[]
}

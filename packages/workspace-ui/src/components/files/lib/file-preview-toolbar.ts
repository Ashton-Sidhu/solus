import { createContext, type Snippet } from 'svelte'

export const [getFilePreviewToolbar, setFilePreviewToolbar] =
  createContext<(actions: Snippet) => () => void>()

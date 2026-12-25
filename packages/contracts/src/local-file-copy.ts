export type LocalFileCopyAction = 'open' | 'reveal' | 'clipboard'
export const MAX_CLIPBOARD_FILE_BYTES = 32 * 1024 * 1024
export type LocalFileCopyResult = 'done' | 'unsafe' | 'unavailable'

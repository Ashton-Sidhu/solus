import { mFallback, msg } from 'gt-react-native'

type MFunctionType = typeof mFallback

const SAVED_VIEW_NAME_MAX_LENGTH = 80

export function savedViewNameError(
  name: string,
  views: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  editingId?: string,
  resolve: MFunctionType = mFallback,
): string | null {
  const trimmed = name.trim()
  if (!trimmed) return resolve(msg('Enter a name for this view.'))
  if (trimmed.length > SAVED_VIEW_NAME_MAX_LENGTH) {
    return resolve(msg('Use {max} characters or fewer.', { max: SAVED_VIEW_NAME_MAX_LENGTH }))
  }
  return views.some(
    (view) => view.id !== editingId && view.name.toLowerCase() === trimmed.toLowerCase(),
  )
    ? resolve(msg('A view with this name already exists.'))
    : null
}

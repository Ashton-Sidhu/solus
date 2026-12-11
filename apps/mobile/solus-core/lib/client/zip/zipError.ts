import { mFallback, msg } from 'gt-react-native'

type MFunctionType = typeof mFallback

const ZIP_ERROR_MESSAGES = {
  'file-too-large': msg('Preview limited to files under 50 MB.'),
  'archive-too-many-entries': msg('This archive contains more than 2,048 entries.'),
  'archive-path-too-long': msg('An archive path is too long to preview.'),
  'archive-expanded-too-large': msg(
    'The expanded archive exceeds the preview size or compression ratio limit.',
  ),
  'password-required': msg('This file requires a password.'),
  'password-incorrect': msg('Incorrect password. Try again.'),
  'encryption-unsupported': msg('This file uses encryption that the preview cannot open.'),
  'zip-unreadable': msg('This is not a readable ZIP archive.'),
  'zip64-unsupported': msg('Unsupported ZIP64 directory.'),
  'zip64-damaged': msg('This ZIP64 directory is too large or damaged.'),
  'zip-directory-damaged': msg('This ZIP directory is damaged.'),
}

type ZipErrorCode = keyof typeof ZIP_ERROR_MESSAGES

type ZipError = Error & { readonly code: ZipErrorCode }

export function zipError(code: ZipErrorCode): ZipError {
  return Object.assign(new Error(zipErrorText(code)), { name: 'ZipError', code })
}

export function isZipError(error: unknown): error is ZipError {
  return error instanceof Error && error.name === 'ZipError' && 'code' in error
}

export function zipErrorText(code: ZipErrorCode, resolve: MFunctionType = mFallback): string {
  return resolve(ZIP_ERROR_MESSAGES[code])
}

import { z } from 'zod'
import { APP_CLIENT_SAVE_MAX_BYTES, parseAppCallName } from '@solus/contracts/apps'
import { desktopUnavailable, type AppDesktopEvent, type AppDesktopFailure, type AppDesktopOperation } from '@solus/contracts/app-desktop'


const valueSchema = z.json()
export type AppCallValue = z.infer<typeof valueSchema>
const argumentsSchema = z.record(z.string(), valueSchema)
export type AppCallArguments = z.infer<typeof argumentsSchema>

export const appCallMessageSchema = z.object({
  type: z.literal('solus-app-call'),
  id: z.number(),
  name: z.string().min(1).max(512),
  args: argumentsSchema.catch({}),
})
export type AppCallMessage = z.infer<typeof appCallMessageSchema>

export type AppResultMessage =
  | { type: 'solus-app-result'; id: number; ok: true; value: AppCallValue }
  | { type: 'solus-app-result'; id: number; ok: false; error: string; failure?: AppDesktopFailure }

export class AppCallFailure extends Error {
  constructor(readonly failure: AppDesktopFailure) {
    super(failure.message)
  }
}

export const APP_DATA_CHANGED_MESSAGE = { type: 'solus-app-event', event: 'data-changed' } as const

const hostAnswerSchema = z.object({ value: valueSchema })

export function appCallValue(answerJson: string): AppCallValue {
  return hostAnswerSchema.parse(JSON.parse(answerJson)).value
}

export const appSavedFileSchema = z.object({
  name: z.string().min(1).max(255),
  type: z.string().max(255).default('application/octet-stream'),
  data: z.string().max(Math.ceil(APP_CLIENT_SAVE_MAX_BYTES / 3) * 4 + 4),
})
export type AppSavedFile = z.infer<typeof appSavedFileSchema>

export interface AppClientAnswers {
  save(file: AppSavedFile): Promise<void>
  desktop?(operation: AppDesktopOperation, args: AppCallArguments): Promise<AppCallValue>
}

export interface AppFrameDesktop {
  call: NonNullable<AppClientAnswers['desktop']>
  subscribe(listener: (event: AppDesktopEvent) => void): () => void
}

export async function answerAppCall(call: (name: string, argumentsJson: string) => Promise<string>, name: string, args: AppCallArguments, client?: AppClientAnswers): Promise<AppCallValue> {
  const target = parseAppCallName(name)
  if (target?.kind === 'desktop') {
    if (!client?.desktop) throw new AppCallFailure(desktopUnavailable())
    return client.desktop(target.operation, args)
  }
  if (target?.kind === 'client') {
    if (!client) throw new Error('This client cannot give you a file from an app.')
    await client.save(appSavedFileSchema.parse(args))
    return null
  }
  return appCallValue(await call(name, JSON.stringify(args)))
}

export async function appResultMessage(id: number, answer: Promise<AppCallValue>): Promise<AppResultMessage> {
  return answer.then(
    (value): AppResultMessage => ({ type: 'solus-app-result', id, ok: true, value }),
    (error): AppResultMessage => error instanceof AppCallFailure
      ? { type: 'solus-app-result', id, ok: false, error: error.message, failure: error.failure }
      : { type: 'solus-app-result', id, ok: false, error: error instanceof Error ? error.message : 'The call failed.' },
  )
}

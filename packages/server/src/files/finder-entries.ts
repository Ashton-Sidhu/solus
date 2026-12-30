import type { FileFinder, Result } from '@ff-labs/fff-node'
import type { DataType, FieldType, JsExternal } from 'ffi-rs'
import { createRequire } from 'node:module'

// `mixedSearch` copies every field and score of every result out of native memory in one
// synchronous loop, which stops the host for hundreds of milliseconds on a large checkout.
// Joining its pages is not an option: a page is only partially sorted, so a file can repeat on
// one page and be absent from all others. This reads one native result in short slices.
// Function names and struct fields must match dist/index.js of the installed @ff-labs/fff-node:
// a wrong one crashes the process.
const SLICE_MS = 8
const ENTRIES_PER_CLOCK_READ = 32
const DIRECTORY_ITEM = 1

interface Ffi extends Pick<typeof import('ffi-rs'), 'DataType' | 'isNullPointer' | 'load' | 'wrapPointer'> {
  // The published type has no result type for a struct.
  restorePointer<T>(params: { retType: FieldType[]; paramsValue: JsExternal[] }): [T]
}

let ffi: Ffi | null = null

function loadFfi(): Ffi {
  const require = createRequire(import.meta.url)
  // The native library is open only in the copy of ffi-rs that the finder loaded.
  return (ffi ??= createRequire(require.resolve('@ff-labs/fff-node'))('ffi-rs'))
}

function call<T extends DataType.External | DataType.Void>(funcName: string, retType: T, paramsType: DataType[], paramsValue: (JsExternal | string | number)[]) {
  return loadFfi().load({ library: 'fff_c', funcName, retType, paramsType, paramsValue, freeResultMemory: false })
}

function readPointer<T>(pointer: JsExternal, type: FieldType): T {
  const { restorePointer, wrapPointer } = loadFfi()
  return restorePointer<T>({ retType: [type], paramsValue: wrapPointer([pointer]) })[0]
}

function readText(pointer: JsExternal): string {
  const { DataType, isNullPointer } = loadFfi()
  return isNullPointer(pointer) ? '' : readPointer<string>(pointer, DataType.String)
}

export interface FinderEntries {
  entries: { relativePath: string; isDirectory: boolean }[]
  totalMatched: number
}

export async function listFinderEntries(finder: FileFinder, limit: number): Promise<Result<FinderEntries>> {
  const { External, I32, I64, String, U32, U8, Void } = loadFfi().DataType
  const handle: JsExternal | null = finder['handle']
  if (!handle) return { ok: false, error: 'The file index was closed.' }

  const response = call('fff_search_mixed', External,
    [External, String, String, U32, U32, U32, I32, U32],
    [handle, '', '', 0, 0, limit, 0, 0])
  const envelope = readPointer<{ success: number; error: JsExternal; handle: JsExternal }>(response,
    { success: U8, error: External, handle: External, int_value: I64 })
  const error = envelope.success === 0 ? readText(envelope.error) || 'Unknown error' : null
  call('fff_free_result', Void, [External], [response])
  if (error !== null) return { ok: false, error }

  // The result owns its memory, so it stays readable when the finder is destroyed between slices.
  const found = envelope.handle
  try {
    const { count, total_matched: totalMatched } = readPointer<{ count: number; total_matched: number }>(found,
      { items: External, scores: External, count: U32, total_matched: U32 })
    const entries: FinderEntries['entries'] = []
    let sliceStart = performance.now()
    for (let index = 0; index < count; index++) {
      if (index % ENTRIES_PER_CLOCK_READ === 0 && performance.now() - sliceStart > SLICE_MS) {
        await new Promise((resolve) => setImmediate(resolve))
        sliceStart = performance.now()
      }
      const item = readPointer<{ item_type: number; relative_path: JsExternal }>(
        call('fff_mixed_search_result_get_item', External, [External, U32], [found, index]),
        { item_type: U8, relative_path: External })
      entries.push({ relativePath: readText(item.relative_path), isDirectory: item.item_type === DIRECTORY_ITEM })
    }
    return { ok: true, value: { entries, totalMatched } }
  } finally {
    call('fff_free_mixed_search_result', Void, [External], [found])
  }
}

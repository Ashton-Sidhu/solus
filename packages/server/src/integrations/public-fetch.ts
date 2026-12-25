import type { FetchLike } from '@modelcontextprotocol/client'
import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import { request } from 'node:https'
import { Readable } from 'node:stream'
import { publicAddressesOf } from '@solus/contracts/public-address'

const NO_BODY = new Set([101, 204, 205, 304])

function headersOf({ rawHeaders }: IncomingMessage): Headers {
  const headers = new Headers()
  for (let index = 0; index < rawHeaders.length; index += 2) headers.append(rawHeaders[index]!, rawHeaders[index + 1]!)
  return headers
}

export function publicFetch(bearer: string | null): FetchLike {
  return async (input, init) => {
    const url = new URL(input)
    if (url.protocol !== 'https:') throw new Error(`The address ${url.host} is not an HTTPS address.`)
    const addresses = await publicAddressesOf(url.hostname)
    if (addresses.length === 0) throw new Error(`The address ${url.host} is not on the public internet.`)
    const { method, headers, body, signal } = new Request(url, init)
    signal.throwIfAborted()
    const sent = new Headers(headers)
    if (bearer) sent.set('authorization', `Bearer ${bearer}`)
    const content = body ? Buffer.from(await new Response(body).arrayBuffer()) : null
    if (content) sent.set('content-length', String(content.byteLength))
    const call = request(url, {
      method,
      headers: Object.fromEntries(sent),
      agent: false,
      signal,
      lookup: (_hostname, options, done) => {
        if (options.all) done(null, addresses)
        else done(null, addresses[0]!.address, addresses[0]!.family)
      },
    })
    call.end(content ?? undefined)
    const [answer]: IncomingMessage[] = await once(call, 'response', { signal })
    if (!answer) throw new Error(`${url.host} gave no answer.`)
    call.on('error', (error) => { answer.destroy(error) })
    const status = answer.statusCode ?? 0
    if (status >= 300 && status < 400) {
      answer.destroy()
      throw new Error(`${url.host} sent a redirect. The MCP server of a service cannot redirect.`)
    }
    // SAFETY: an IncomingMessage has no encoding set, so each chunk of its web stream is a Uint8Array.
    return new Response(NO_BODY.has(status) ? null : Readable.toWeb(answer) as ReadableStream<Uint8Array>, { status, statusText: answer.statusMessage, headers: headersOf(answer) })
  }
}

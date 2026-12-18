import { randomBytes } from 'node:crypto'
import type { Locator, Page } from 'playwright-core'

interface Snapshot {
  refs?: Map<string, string>
}

const snapshots = new WeakMap<Page, Snapshot | null>()
const namespace = randomBytes(10).toString('hex')
let sequence = 0

const TREE_KEY = /(?:^|\n) *- (?:'(?:[^'\n]|'')*'|[a-z][^\n]*?)(?=:(?: |\n|$)|\n|$)/g
const NODE_PREFIX = /^(\n? *- '?[\w-]+(?: "(?:[^"\\]|\\.)*"| \/(?:.*\/)?)?(?: \[(?:checked(?:=mixed)?|disabled|expanded|active|invalid(?:=grammar|=spelling)?|level=\d+|pressed(?:=mixed)?|selected|aria-hidden)\])*)/
const REF_ATTRIBUTE = / \[ref=((?:f\d+)?e\d+)\](?=(?: \[cursor=pointer\])?(?: \[box=-?\d+,-?\d+,\d+,\d+\])?'?$)/
const NODE_WITH_REF = new RegExp(NODE_PREFIX.source + REF_ATTRIBUTE.source)

export function invalidateRefs(page: Page): void {
  if (snapshots.has(page)) snapshots.set(page, null)
}

export function beginSnapshot(page: Page) {
  if (page.isClosed()) throw new Error('This tab is closed. Run browser_snapshot on an open tab.')
  if (!snapshots.has(page)) {
    const revoke = () => invalidateRefs(page)
    page.on('framenavigated', revoke)
    page.on('framedetached', revoke)
    page.on('dialog', revoke)
    page.on('close', revoke)
  }

  const snapshot: Snapshot = {}
  snapshots.set(page, snapshot)
  const generation = namespace + (++sequence).toString(36)
  return {
    publish(tree: string): string {
      if (snapshots.get(page) !== snapshot || snapshot.refs) {
        throw new Error('The page or snapshot changed during capture. Run browser_snapshot again.')
      }
      const refs = new Map<string, string>()
      const issueRef = (_: string, prefix: string, nativeRef: string) => {
        const ref = `s${generation}-${nativeRef}`
        refs.set(ref, nativeRef)
        return `${prefix} [ref=${ref}]`
      }
      const result = tree.replace(TREE_KEY, (key) => key.replace(NODE_WITH_REF, issueRef))
      snapshot.refs = refs
      return result
    },
  }
}

export function targetLocator(page: Page, ref: string): Locator {
  const nativeRef = snapshots.get(page)?.refs?.get(ref.replace(/^aria-ref=/, ''))
  if (!nativeRef) {
    throw new Error('This element ref is invalid, stale, or from another tab. Run browser_snapshot on this tab and use a ref from that snapshot.')
  }
  return page.locator(`aria-ref=${nativeRef}`)
}

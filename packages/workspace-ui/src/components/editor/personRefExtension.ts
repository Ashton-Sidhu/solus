import { mergeAttributes } from '@tiptap/core'
import { PersonReference } from '@solus/document-model/person-reference'
import { tokenClassName, TOKEN_ICONS } from './tokenStyle'
import { mentionLabel, type PersonStanding } from '../mentions/lib/mentions'
import { personMentionMarkdown } from '@solus/contracts/mentions'
import { REFERENCE_ATTRIBUTE } from './reference-clipboard'

export interface PersonRefAttrs {
  userId: string
  name: string
}

export function createPersonRefExtension(standing: (userId: string) => PersonStanding) {
  return PersonReference.extend({
    renderText({ node }) {
      const attrs = node.attrs as PersonRefAttrs
      return mentionLabel(attrs, standing(attrs.userId))
    },
    renderHTML({ node, HTMLAttributes }) {
      const attrs = node.attrs as PersonRefAttrs
      const current = standing(attrs.userId)
      const label = mentionLabel(attrs, current)
      const reference = personMentionMarkdown(attrs)
      if (current.kind === 'left') {
        return ['span', mergeAttributes(HTMLAttributes, { 'data-person-ref': attrs.userId, [REFERENCE_ATTRIBUTE]: reference, contenteditable: 'false', class: 'solus-mention-left' }), label]
      }
      return [
        'span',
        mergeAttributes(HTMLAttributes, { 'data-person-ref': attrs.userId, [REFERENCE_ATTRIBUTE]: reference, contenteditable: 'false', class: tokenClassName('person') }),
        ['span', { class: 'solus-token__icon' }, TOKEN_ICONS.person],
        ['span', {}, label],
      ]
    },
  })
}

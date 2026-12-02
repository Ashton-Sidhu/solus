import { describe, expect, test } from 'bun:test'
import { answeredQuestionRoom, questionAnchorScrollTop } from '@solus/workspace-ui/components/conversation/lib/question-scroll'

describe('conversation question scroll anchoring', () => {
  test('keeps preceding turn context visible above a newly mounted question', () => {
    expect(questionAnchorScrollTop(900, 500, 600)).toBe(1250)
  })

  test('caps the retained context so large viewports still reveal the question', () => {
    expect(questionAnchorScrollTop(900, 700, 1000)).toBe(1440)
  })

  test('does not scroll before the start of a short conversation', () => {
    expect(questionAnchorScrollTop(0, 80, 600)).toBe(0)
  })
})

describe('room kept when a question card leaves', () => {
  // The traced case: the card leaves while the reader is at the end. Without
  // the room the browser clamps the view and the transcript drops by the card.
  test('keeps the transcript height when the view would otherwise drop', () => {
    expect(answeredQuestionRoom({ scrollTop: 309, scrollHeight: 776, clientHeight: 452, contentHeight: 650, cardHeight: 239 })).toBe(650)
  })

  test('keeps no room when the end of the transcript is far below the view', () => {
    expect(answeredQuestionRoom({ scrollTop: 0, scrollHeight: 2000, clientHeight: 452, contentHeight: 1880, cardHeight: 239 })).toBeNull()
  })

  test('keeps no room when the transcript is shorter than the view', () => {
    expect(answeredQuestionRoom({ scrollTop: 0, scrollHeight: 452, clientHeight: 452, contentHeight: 440, cardHeight: 239 })).toBeNull()
  })
})

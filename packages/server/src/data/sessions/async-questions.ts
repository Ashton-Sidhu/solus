import { z } from 'zod'
import { questionReply } from '@solus/contracts/question-history'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { invalidateCachedRowsDigest } from './history-blocks'
import type { NormalizedEvent, QuestionAnswer } from '@solus/contracts/types'
import { getDb } from '../../db'

/** How long an answered or dismissed question is kept, so a reload can still rebuild its receipt (plan 029 §7). */
const SETTLED_QUESTION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

type AsyncQuestionEvent = Extract<NormalizedEvent, { type: 'question_request' }>

const asyncQuestionRowSchema = z.object({
  question_id: z.string(),
  agent_session_id: z.string(),
  questions_json: z.string(),
})

const questionsSchema = z.array(z.object({
  id: z.string().optional(),
  header: z.string().optional(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional(), preview: z.string().optional() })),
  multiSelect: z.boolean(),
}))

/** Manages persisted async questions and keeps an in-memory set of sessions with answered questions so history reads skip SQLite when none exist. */
export class AsyncQuestionStore {
  private recoveredAfterStart = false
  private answeredSessionsDb: ReturnType<typeof getDb> | null = null
  private answeredAgentSessions: Set<string> | null = null

  constructor(private readonly resolveDb: () => ReturnType<typeof getDb> = getDb) {}

  private questionDb() {
    const db = this.resolveDb()
    if (this.answeredSessionsDb !== db) {
      this.answeredSessionsDb = db
      this.answeredAgentSessions = null
    }
    if (!this.recoveredAfterStart) {
      // A host can stop after claiming a reply but before dispatching it.
      db.prepare("UPDATE async_questions SET state = 'pending' WHERE state = 'delivering'").run()
      this.recoveredAfterStart = true
    }
    return db
  }

  private knownAnsweredAgentSessions(): Set<string> {
    const db = this.questionDb()
    if (this.answeredAgentSessions) return this.answeredAgentSessions
    const rows = z.array(z.object({ agent_session_id: z.string() })).parse(
      db.prepare("SELECT DISTINCT agent_session_id FROM async_questions WHERE state = 'answered'").all(),
    )
    this.answeredAgentSessions = new Set(rows.map((row) => row.agent_session_id))
    return this.answeredAgentSessions
  }

  /** Remove settled questions past their retention. Run beside the `run_exchanges` prune. */
  pruneSettled(now = Date.now()): void {
    const result = this.questionDb().prepare('DELETE FROM async_questions WHERE retained_until IS NOT NULL AND retained_until <= ?').run(now)
    if (result.changes > 0) this.answeredAgentSessions = null
  }

  saveQuestion(sessionId: string, agentSessionId: string, event: AsyncQuestionEvent): boolean {
    return this.questionDb().prepare(`
      INSERT OR IGNORE INTO async_questions (question_id, session_id, agent_session_id, questions_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(event.questionId, sessionId, agentSessionId, JSON.stringify(event.questions), Date.now()).changes === 1
  }

  pendingQuestions(sessionId: string): AsyncQuestionEvent[] {
    const rows = asyncQuestionRowSchema.array().parse(this.questionDb().prepare(`
      SELECT question_id, session_id, agent_session_id, questions_json
      FROM async_questions WHERE session_id = ? AND state = 'pending' ORDER BY created_at
    `).all(sessionId))
    return rows.map((row) => ({
      type: 'question_request',
      questionId: row.question_id,
      responseMode: 'message',
      questions: questionsSchema.parse(JSON.parse(row.questions_json)),
    }))
  }

  /** Whether the session has a message-mode question the person has not answered. */
  hasPending(sessionId: string): boolean {
    return this.questionDb().prepare("SELECT 1 FROM async_questions WHERE session_id = ? AND state = 'pending' LIMIT 1").get(sessionId) != null
  }

  /** The sessions, of those named, that have a message-mode question the person has not answered. */
  sessionsWithPending(sessionIds: readonly string[]): Set<string> {
    if (sessionIds.length === 0) return new Set()
    const rows = z.array(z.object({ session_id: z.string() })).parse(this.questionDb().prepare(`
      SELECT DISTINCT session_id FROM async_questions
      WHERE state = 'pending' AND session_id IN (${sessionIds.map(() => '?').join(', ')})
    `).all(...sessionIds))
    return new Set(rows.map((row) => row.session_id))
  }

  claim(sessionId: string, questionId: string): { agentSessionId: string; questions: AsyncQuestionEvent['questions'] } | null {
    const db = this.questionDb()
    const claimed = db.prepare(`
      UPDATE async_questions SET state = 'delivering'
      WHERE question_id = ? AND session_id = ? AND state = 'pending'
    `).run(questionId, sessionId)
    if (claimed.changes !== 1) return null
    const row = asyncQuestionRowSchema.parse(db.prepare(`
      SELECT question_id, session_id, agent_session_id, questions_json
      FROM async_questions WHERE question_id = ?
    `).get(questionId))
    return { agentSessionId: row.agent_session_id, questions: questionsSchema.parse(JSON.parse(row.questions_json)) }
  }

  /** `answered` and `dismissed` are final and start the retention clock; `pending` reopens the question. */
  settle(questionId: string, state: 'pending' | 'answered' | 'dismissed'): void {
    const retainedUntil = state === 'pending' ? null : Date.now() + SETTLED_QUESTION_RETENTION_MS
    this.questionDb().prepare("UPDATE async_questions SET state = ?, retained_until = ? WHERE question_id = ? AND state = 'delivering'")
      .run(state, retainedUntil, questionId)
    if (state === 'answered') this.answeredAgentSessions = null
  }

  /** Save the answer before delivery so a reload can reconstruct the receipt. */
  saveAnswer(questionId: string, answers: QuestionAnswer['answers']): void {
    this.questionDb().prepare("UPDATE async_questions SET answers_json = ? WHERE question_id = ? AND state = 'delivering'")
      .run(JSON.stringify(answers), questionId)
  }

  /** Replace only confirmed async replies; ordinary user prompts stay intact. */
  restoreAnswers(agentSessionId: string, messages: SessionLoadMessage[]): void {
    if (!this.knownAnsweredAgentSessions().has(agentSessionId)) return
    const rows = z.array(asyncQuestionRowSchema.extend({ answers_json: z.string().nullable() })).parse(
      this.questionDb().prepare(`SELECT question_id, agent_session_id, questions_json, answers_json
        FROM async_questions WHERE agent_session_id = ? AND state = 'answered' ORDER BY created_at`).all(agentSessionId),
    )
    for (const row of rows) {
      if (!row.answers_json || messages.some((message) => message.questionAnswer?.questionId === row.question_id)) continue
      const questions = questionsSchema.parse(JSON.parse(row.questions_json))
      const answers = z.record(z.string(), z.string()).parse(JSON.parse(row.answers_json))
      const questionIndex = messages.findIndex((message) => message.role === 'assistant'
        && message.messageId !== undefined && row.question_id === `codex-async:${agentSessionId}:${message.messageId}`)
      for (let index = questionIndex + 1; index < messages.length; index++) {
        const message = messages[index]
        if (message.role !== 'user' || message.parentToolUseId || message.questionAnswer) continue
        const answer = { questionId: row.question_id, questions, answers }
        if (message.content !== questionReply(answer)) continue
        message.role = 'system'
        message.content = ''
        message.messageId = `question-answer-${row.question_id}`
        message.questionAnswer = answer
        invalidateCachedRowsDigest(messages)
        break
      }
      if (questionIndex >= 0) {
        messages.splice(questionIndex, 1)
        invalidateCachedRowsDigest(messages)
      }
    }
  }
}

export const asyncQuestionStore = new AsyncQuestionStore()

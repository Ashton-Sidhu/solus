import { z } from 'zod'
import { AcpChildSessions, type AcpChildSession, type AcpChildStep } from './acp-child-sessions'
import { AcpForegroundWork, type AcpForegroundEnd } from './acp-foreground-work'
import { sessionNotificationSchema, type AcpPermissionRequest, type AcpSessionUpdate, type AcpToolCall } from './acp-protocol'
import { permissionFromV2, sessionUpdateV2Schema, type AcpV2SessionUpdate } from './acp-v2-protocol'
import { AcpV2Updates } from './acp-v2-updates'

type JsonValue = z.core.util.JSONType
type MessageUpdate = Extract<AcpV2SessionUpdate, { sessionUpdate: 'session_message' | 'session_message_chunk' }>

export interface AcpV2SessionHost {
  onRootUpdate(update: AcpSessionUpdate): void
  onRootEnd(end: AcpForegroundEnd): void
  onChildStep(step: AcpChildStep): void
}

interface SessionMessage {
  sender: string | null
  recipient: string | null
  senderMessageId: string | null
  text: string
}

export interface AcpV2PermissionCall {
  request: AcpPermissionRequest
  child: AcpChildSession | null
  toolCall: AcpToolCall | null
}

const MAX_EARLY_UPDATES = 500
const MAX_MESSAGES = 1_000
const CHILD_WORK = new Set<AcpSessionUpdate['sessionUpdate']>(['agent_message_chunk', 'agent_thought_chunk', 'tool_call_update', 'plan'])

export class AcpV2Session {
  readonly children = new AcpChildSessions()
  readonly foreground = new AcpForegroundWork()
  private rootId: string | null = null
  private updates = new AcpV2Updates()
  private readonly messages = new Map<string, SessionMessage>()
  private early: Array<JsonValue | undefined> = []

  constructor(private readonly host: AcpV2SessionHost) {}

  open(rootId: string): void {
    this.rootId = rootId
    this.children.clear()
    this.messages.clear()
    this.updates = new AcpV2Updates()
    const early = this.early
    this.early = []
    for (const params of early) this.receive(params)
  }

  receive(params: JsonValue | undefined): void {
    if (this.rootId === null) {
      if (this.early.length < MAX_EARLY_UPDATES) this.early.push(params)
      return
    }
    const notification = sessionNotificationSchema.safeParse(params)
    const update = notification.success ? sessionUpdateV2Schema.safeParse(notification.data.update) : null
    if (!notification.success || !update?.success) return
    const { sessionId } = notification.data
    if (sessionId === this.rootId) return this.receiveRoot(this.rootId, update.data)
    const child = this.children.get(sessionId)
    if (child) this.receiveChild(this.rootId, child, update.data)
  }

  sessionFor(sessionId: string): 'root' | AcpChildSession | null {
    return sessionId === this.rootId ? 'root' : this.children.get(sessionId) ?? null
  }

  permission(params: JsonValue | undefined): AcpV2PermissionCall | null {
    const permission = permissionFromV2(params)
    const session = this.sessionFor(permission.sessionId)
    if (!session) return null
    const child = session === 'root' ? null : session
    const call = permission.toolCall && (child?.updates ?? this.updates).permissionTool(permission.toolCall)
    return { request: permission.request(call), child, toolCall: call }
  }

  private receiveRoot(rootId: string, update: AcpV2SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'state_update': {
        const end = this.foreground.report(update)
        if (end) this.host.onRootEnd(end)
        return
      }
      case 'user_message':
      case 'user_message_chunk':
        return this.updates.endMessage()
      case 'subagent_update':
        return this.announce(rootId, rootId, update)
      case 'session_message':
      case 'session_message_chunk':
        return this.receiveMessage(rootId, update)
      default: {
        const translated = this.updates.translate(update)
        if (translated) this.host.onRootUpdate(translated)
      }
    }
  }

  private receiveChild(rootId: string, child: AcpChildSession, update: AcpV2SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'state_update':
        this.children.report(child, update)
        return this.host.onChildStep({ kind: 'changed', child })
      case 'subagent_update':
        return this.announce(child.id, rootId, update)
      case 'session_message':
      case 'session_message_chunk':
        return this.receiveMessage(child.id, update)
      default: {
        const translated = child.updates.translate(update)
        if (!translated || !CHILD_WORK.has(translated.sessionUpdate)) return
        this.children.infer(child)
        this.host.onChildStep({ kind: 'update', child, update: translated })
      }
    }
  }

  private announce(outerSessionId: string, rootId: string, update: Extract<AcpV2SessionUpdate, { sessionUpdate: 'subagent_update' }>): void {
    const child = this.children.announce(outerSessionId, rootId, update)
    if (child) this.host.onChildStep({ kind: 'changed', child })
  }

  private receiveMessage(sessionId: string, update: MessageUpdate): void {
    const key = JSON.stringify([sessionId, update.messageId])
    const message = this.messages.get(key) ?? { sender: null, recipient: null, senderMessageId: null, text: '' }
    if (this.messages.size < MAX_MESSAGES) this.messages.set(key, message)
    if (update.sessionUpdate === 'session_message_chunk') message.text += update.content.text ?? ''
    else {
      if (update.senderSessionId !== undefined) message.sender = update.senderSessionId
      if (update.recipientSessionId !== undefined) message.recipient = update.recipientSessionId
      if (update.senderMessageId !== undefined) message.senderMessageId = update.senderMessageId
      if (update.content !== undefined) message.text = (update.content ?? []).map((block) => block.text ?? '').join('')
    }
    const recipient = message.recipient ? this.children.get(message.recipient) : undefined
    const sender = message.sender ? this.children.get(message.sender) : undefined
    if (recipient && (message.sender === null || message.sender === recipient.parentId)) {
      this.children.infer(recipient)
      const launchId = sessionId === recipient.parentId ? update.messageId : message.senderMessageId ?? update.messageId
      this.host.onChildStep({ kind: 'delegated', child: recipient, launchId, prompt: message.text })
    } else if (sender && message.recipient === sender.parentId) {
      this.children.replied(sender)
      this.host.onChildStep({ kind: 'changed', child: sender })
    }
  }
}

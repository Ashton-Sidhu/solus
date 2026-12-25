import { localApi } from "@solus/client-core/local-api"
import type { Component } from "svelte"
import { toast, type ExternalToast } from "svelte-sonner"
import ToastDetail from "../components/ui/sonner/toast-detail.svelte"
import { cn } from "./tw"

export type ToastId = string | number

export type ToastVariant = "info" | "success" | "error" | "undo"

export interface ToastAction {
  label: string
  onAction: () => void
}

export interface ToastRow {
  label: string
  status: string
  tone?: "running" | "done" | "failed"
  action?: ToastAction
}

export interface ToastSpec {
  message: string
  description?: string
  variant?: ToastVariant
  duration?: number
  action?: ToastAction
  actions?: ToastAction[]
  onDismiss?: () => void
  closeButton?: boolean
  id?: ToastId
  class?: string
  icon?: Component
  progress?: number
  rows?: ToastRow[]
}

export interface ProgressToast {
  update(message: string): void
  setAction(action: ToastAction | null): void
  success(message: string, opts?: ToastOptions): void
  error(message: string, opts?: ToastOptions): void
  info(message: string, opts?: ToastOptions): void
  dismiss(): void
}

interface ActiveToast {
  id?: ToastId
  onDismiss?: () => void
  settled: boolean
}

type ToastOptions = Omit<ToastSpec, "message" | "variant">

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }

    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    document.body.appendChild(textarea)
    try {
      textarea.select()
      return document.execCommand("copy")
    } finally {
      textarea.remove()
    }
  } catch {
    return (await localApi.writeClipboardText?.(text).catch(() => false)) ?? false
  }
}

const TOAST_LINE_CHARACTERS = 40
const TOAST_INLINE_LINES = 3

export function isLongToastMessage(text: string): boolean {
  let lines = 0
  for (const line of text.split("\n")) {
    lines += Math.max(1, Math.ceil(line.length / TOAST_LINE_CHARACTERS))
    if (lines > TOAST_INLINE_LINES) return true
  }
  return false
}

class ToastService {
  #active = new Map<ToastId, ActiveToast>()

  show(spec: ToastSpec): ToastId {
    if (spec.id !== undefined) this.#settle(this.#active.get(spec.id), true)

    const actions = spec.actions?.length ? spec.actions : spec.action ? [spec.action] : []
    const description = spec.rows ? spec.rows.map((row) => row.status ? `${row.label}: ${row.status}` : row.label).join("\n") : spec.description
    const active: ActiveToast = { onDismiss: spec.onDismiss, settled: false }

    const toastOptions: ExternalToast = {
      id: spec.id,
      class: spec.class,
      icon: spec.icon,
      closeButton: spec.closeButton,
      description: description === undefined ? undefined : ToastDetail,
      componentProps:
        description === undefined
          ? undefined
          : {
              title: spec.message,
              text: description,
              opensDialog: !spec.rows && isLongToastMessage(description),
              progress: spec.progress,
              rows: spec.rows,
              onExpand: () => this.#expand(active, spec, description),
            },
      duration: spec.duration,
      onDismiss: () => this.#settle(active, true),
      onAutoClose: () => this.#settle(active, true),
      action: actions[0]
        ? {
            label: actions[0].label,
            onClick: () => this.#runAction(active, actions[0]),
          }
        : undefined,
      cancel: actions[1]
        ? {
            label: actions[1].label,
            onClick: () => this.#runAction(active, actions[1]),
          }
        : undefined,
    }

    const id = this.#render(spec.variant, spec.message, toastOptions)
    active.id = id
    this.#active.set(id, active)
    return id
  }

  success(message: string, opts?: ToastOptions): ToastId {
    return this.show({ ...opts, message, variant: "success" })
  }

  error(message: string, opts?: ToastOptions): ToastId {
    const copy = opts?.description ? `${message}\n${opts.description}` : message
    const copyAction: ToastAction = {
      label: "Copy",
      onAction: () => void copyText(copy),
    }

    if (opts?.actions?.length) {
      return this.show({ ...opts, message, variant: "error", actions: [...opts.actions, copyAction] })
    }

    if (opts?.action) {
      return this.show({ ...opts, message, variant: "error", action: undefined, actions: [opts.action, copyAction] })
    }

    return this.show({ ...opts, message, variant: "error", action: copyAction })
  }

  info(message: string, opts?: ToastOptions): ToastId {
    return this.show({ ...opts, message, variant: "info" })
  }

  progress(message: string): ProgressToast {
    const active: ActiveToast = { settled: false }
    let title = message
    let action: ToastAction | null = null

    const render = () => {
      if (active.settled) return
      const shownAction = action
      active.id = toast(title, {
        id: active.id,
        class: "solus-toast-progress",
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
        onDismiss: () => this.#settle(active, true),
        action: shownAction
          ? {
              label: shownAction.label,
              onClick: (event) => {
                event.preventDefault()
                shownAction.onAction()
              },
            }
          : undefined,
      })
      this.#active.set(active.id, active)
    }
    render()

    const settleWith = (variant: ToastVariant, terminalMessage: string, opts?: ToastOptions) => {
      const slotId = active.settled ? undefined : active.id
      this.#settle(active, false)
      this.show({ ...opts, message: terminalMessage, variant, closeButton: true, id: slotId })
    }

    return {
      update: (next: string) => {
        title = next
        render()
      },
      setAction: (next) => {
        action = next
        render()
      },
      success: (terminalMessage, opts) => settleWith("success", terminalMessage, opts),
      error: (terminalMessage, opts) => {
        const slotId = active.settled ? undefined : active.id
        this.#settle(active, false)
        this.error(terminalMessage, { ...opts, closeButton: true, id: slotId })
      },
      info: (terminalMessage, opts) => settleWith("info", terminalMessage, opts),
      dismiss: () => {
        const slotId = active.settled ? undefined : active.id
        this.#settle(active, false)
        if (slotId !== undefined) toast.dismiss(slotId)
      },
    }
  }

  undo(
    message: string,
    onUndo: () => void,
    opts?: { actionLabel?: string; duration?: number; onDismiss?: () => void },
  ): ToastId {
    return this.show({
      message,
      variant: "undo",
      duration: opts?.duration,
      onDismiss: opts?.onDismiss,
      action: { label: opts?.actionLabel ?? "Undo", onAction: onUndo },
    })
  }

  dismiss(id?: ToastId): boolean {
    if (id === undefined) {
      if (this.#active.size === 0) return false
      for (const active of [...this.#active.values()]) this.#dismissActive(active)
      return true
    }

    const active = this.#active.get(id)
    if (!active) return false
    this.#dismissActive(active)
    return true
  }

  isActive(id: ToastId): boolean {
    return this.#active.has(id)
  }

  #dismissActive(active: ActiveToast): void {
    const id = active.id
    this.#settle(active, true)
    if (id !== undefined) toast.dismiss(id)
  }

  #expand(active: ActiveToast, spec: ToastSpec, description: string): void {
    if (active.settled || active.id === undefined) return
    this.#render(spec.variant, spec.message, {
      id: active.id,
      description,
      duration: Number.POSITIVE_INFINITY,
      class: cn(spec.class, "solus-toast-expanded"),
    })
  }

  #render(variant: ToastVariant | undefined, message: string, options: ExternalToast): ToastId {
    switch (variant) {
      case "success":
        return toast.success(message, options)
      case "error":
        return toast.error(message, options)
      case "info":
        return toast.info(message, options)
      default:
        return toast(message, options)
    }
  }

  #runAction(active: ActiveToast, action: ToastAction): void {
    this.#settle(active, false)
    action.onAction()
  }

  #settle(active: ActiveToast | undefined, commit: boolean): void {
    if (!active || active.settled) return
    active.settled = true
    if (active.id !== undefined && this.#active.get(active.id) === active) this.#active.delete(active.id)
    if (commit) active.onDismiss?.()
  }
}

export const toasts = new ToastService()

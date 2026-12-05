export interface OpenToastMessage {
  title: string
  text: string
}

class ToastMessageDialog {
  message = $state<OpenToastMessage | null>(null)

  open(message: OpenToastMessage): void {
    this.message = message
  }

  close(): void {
    this.message = null
  }
}

export const toastMessageDialog = new ToastMessageDialog()

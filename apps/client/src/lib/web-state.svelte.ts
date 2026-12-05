class WebState {
  openedFromLink = false

  serverSetupOpen: boolean = $state(false)

  openServerSetup() {
    this.serverSetupOpen = true
  }

  closeServerSetup() {
    this.serverSetupOpen = false
  }
}

export const webState = new WebState()

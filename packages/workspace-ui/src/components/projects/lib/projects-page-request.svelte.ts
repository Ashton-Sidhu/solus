class ProjectsPageRequest {
  isNewAsked = $state(false)

  askNew(): void {
    this.isNewAsked = true
  }

  takeNew(): boolean {
    const asked = this.isNewAsked
    this.isNewAsked = false
    return asked
  }
}

export const projectsPageRequest = new ProjectsPageRequest()

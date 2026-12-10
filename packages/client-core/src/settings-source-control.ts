import type { SourceControlWritingMode } from '@solus/contracts/types'

export const githubSetting = { label: 'GitHub' }

export const sourceControlWritingOptions = {
    repo_conventions: {
      label: "Repository conventions",
      description: "Commits and pull requests match each repository's history.",
    },
    conventional_commits: {
      label: "Conventional Commits",
      description: "Commits use Conventional Commit prefixes. Pull requests stay short and plain.",
    },
    custom: {
      label: "Custom instructions",
      description: "Your instructions shape commits, branch names, and pull requests.",
    },
  } satisfies Record<SourceControlWritingMode, { label: string; description: string }>;

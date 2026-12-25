export function projectRow(folderName: string, projectName?: string) {
  return {
    label: projectName || folderName,
    tooltip: projectName ? `Project ${projectName} · Works in ${folderName}` : undefined,
  }
}

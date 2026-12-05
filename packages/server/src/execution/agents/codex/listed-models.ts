import type { Model } from './generated/v2/Model'

let listedModels: Model[] = []

export function rememberCodexModels(models: Model[]): void {
  listedModels = models
}

export function codexWritingModel(requested: string, models: Model[] = listedModels): string {
  if (!models.length || models.some((model) => model.model === requested)) return requested
  return (models.find((model) => model.isDefault) ?? models.find((model) => !model.upgrade) ?? models[0]!).model
}

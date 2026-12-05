export interface StepTextPart {
  text: string
  isCode: boolean
}

export function stepTextParts(text: string): StepTextPart[] {
  return text.split('`').map((part, index) => ({ text: part, isCode: index % 2 === 1 })).filter((part) => part.text)
}

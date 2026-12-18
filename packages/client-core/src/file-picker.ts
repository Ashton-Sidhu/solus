export function pickFiles(pickerDocument = document): Promise<File[]> {
  return new Promise((resolve) => {
    const input = pickerDocument.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.hidden = true
    const finish = (files: File[]) => {
      input.remove()
      resolve(files)
    }
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])), { once: true })
    input.addEventListener('cancel', () => finish([]), { once: true })
    pickerDocument.body.append(input)
    input.click()
  })
}

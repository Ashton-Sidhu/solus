module.exports = async function sign(options) {
  const { sign: signApplication } = await import('@electron/osx-sign')
  await signApplication({ ...options, batchCodesignCalls: true })
}

const canvas = document.querySelector('canvas')
const title = document.querySelector('h1')
const detail = document.querySelector('p')
const cancel = document.querySelector('#cancel')
const browser = document.querySelector('#browser')
const phone = document.querySelector('#phone')

cancel.onclick = () => window.close()
document.onkeydown = event => {
  if (event.key === 'Escape') window.close()
}

window.choosePasskey = origin => new Promise(resolve => {
  document.querySelector('#site').textContent = origin
  browser.onclick = () => resolve('browser')
  phone.onclick = () => {
    document.querySelector('footer').hidden = true
    cancel.focus()
    title.textContent = 'Getting the QR code'
    detail.textContent = 'Allow Bluetooth access if your Mac asks.'
    resolve('phone')
  }
})

window.scanPasskey = pixels => {
  const width = Math.sqrt(pixels.length)
  const scale = Math.floor(canvas.width / (width + 8))
  const start = Math.floor((canvas.width - width * scale) / 2)
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000'
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] === '1') context.fillRect(start + (i % width) * scale, start + Math.floor(i / width) * scale, scale, scale)
  }
  title.textContent = 'Scan with your phone'
  detail.textContent = 'Scan this code with your phone’s camera. Keep your phone near your Mac.'
  canvas.hidden = false
}

window.finishScan = connected => {
  canvas.hidden = true
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
  title.textContent = connected ? 'Check your phone' : 'Could not sign in'
  detail.textContent = connected
    ? 'Confirm the site and approve the sign-in on your phone.'
    : 'Check your internet connection and Bluetooth access for Solus. Make sure your phone has a passkey for this site, then try again.'
  if (!connected) {
    cancel.title = 'Close (Esc)'
    cancel.setAttribute('aria-label', 'Close')
  }
}

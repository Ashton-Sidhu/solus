import { pngPixelSize } from '../docs/png'
import type { BrowserSurfaceDriver } from './surface-driver'

// Decode inside the visited page so its origin, CSP and browser profile apply.
export async function pageFavicon(driver: BrowserSurfaceDriver, address: string) {
  const data = await driver.evaluate(String.raw`(async () => {
    if (location.href !== ${JSON.stringify(address)}) return '';
    if (document.readyState === 'loading') {
      await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    }
    const icons = Array.from(document.querySelectorAll('link[rel~="icon" i][href]'))
      .filter(link => !link.media || matchMedia(link.media).matches)
      .map(link => link.href).reverse().slice(0, 3);
    icons.push(location.origin + '/favicon.ico');
    for (const src of new Set(icons)) {
      if (!/^(https?:|data:image\/|blob:)/i.test(src)) continue;
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.referrerPolicy = 'no-referrer';
      image.src = src;
      try {
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.getContext('2d').drawImage(image, 0, 0, 32, 32);
        return canvas.toDataURL();
      } catch {}
    }
    return '';
  })()`)
  if (data.length > 6144 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(data)) return
  const size = pngPixelSize(Buffer.from(data.slice('data:image/png;base64,'.length), 'base64'))
  if (size?.width === 32 && size.height === 32) return data
}

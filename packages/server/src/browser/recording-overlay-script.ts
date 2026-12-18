
const GLOBAL = '__solusRecordingOverlay'
const HIGHLIGHT = 'rgb(217, 119, 87)'

export const RECORDING_POINTER_GLIDE_MS = 300

export function recordingGlideExpression(point: { x: number; y: number }): string {
  return `window[${JSON.stringify(GLOBAL)}]?.glide(${point.x}, ${point.y})`
}

export function recordingOverlayExpression(enabled: boolean): string {
  return `(() => {
  const existing = window[${JSON.stringify(GLOBAL)}];
  if (!${enabled}) {
    if (existing) existing.remove();
    return 'null';
  }
  if (existing) return 'null';
  const HIGHLIGHT = ${JSON.stringify(HIGHLIGHT)};
  const root = document.createElement('div');
  root.setAttribute('data-solus-recording-overlay', '');
  root.popover = 'manual';
  // Reset the popover UA styles, so the root still covers the viewport.
  root.style.cssText = 'position:fixed;inset:0;width:auto;height:auto;margin:0;border:0;padding:0;background:transparent;'
    + 'pointer-events:none;z-index:2147483647;overflow:hidden;';
  const keys = document.createElement('div');
  keys.style.cssText = 'position:absolute;left:50%;bottom:24px;transform:translateX(-50%);display:flex;gap:6px;';
  root.appendChild(keys);

  const pointer = document.createElement('div');
  pointer.style.cssText = 'position:absolute;left:0;top:0;width:16px;height:20px;display:none;'
    + 'filter:drop-shadow(0 1px 2px #333);';
  const arrow = document.createElement('div');
  arrow.style.cssText = 'width:100%;height:100%;background:white;clip-path:polygon(0 0,100% 62%,49% 65%,22% 100%);';
  pointer.appendChild(arrow);
  root.appendChild(pointer);
  const position = (x, y) => 'translate(' + x + 'px,' + y + 'px)';
  const onMove = (event) => {
    if (pointer.style.display === 'none') return;
    pointer.style.transform = position(event.clientX, event.clientY);
  };
  const onPointer = (event) => {
    const ripple = document.createElement('div');
    ripple.style.cssText = 'position:absolute;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;'
      + 'border:3px solid ' + HIGHLIGHT + ';background:rgba(217,119,87,0.25);'
      + 'left:' + event.clientX + 'px;top:' + event.clientY + 'px;';
    root.appendChild(ripple);
    ripple.animate(
      [{ transform: 'scale(0.5)', opacity: 1 }, { transform: 'scale(1.8)', opacity: 0 }],
      { duration: 600, easing: 'ease-out' },
    ).onfinish = () => ripple.remove();
  };

  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
  let typing = null;
  const label = (event) => {
    const parts = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.metaKey) parts.push('Cmd');
    const printable = event.key.length === 1;
    if (event.shiftKey && !printable) parts.push('Shift');
    parts.push(event.key === ' ' ? 'Space' : event.key);
    return parts.join('+');
  };
  const fade = (chip) => {
    clearTimeout(chip.fadeTimer);
    chip.fadeTimer = setTimeout(() => {
      chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300 }).onfinish = () => {
        chip.remove();
        if (typing === chip) typing = null;
      };
    }, 1200);
  };
  const onKey = (event) => {
    if (MODIFIERS.has(event.key)) return;
    const target = event.target;
    const secret = target && target.type === 'password';
    const plain = event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (plain && typing && typing.isConnected) {
      // Consecutive characters join one chip, so typing reads as a word
      // rather than a row of letters.
      typing.textContent = (typing.textContent + (secret ? '•' : event.key)).slice(-24);
      fade(typing);
      return;
    }
    const chip = document.createElement('div');
    chip.style.cssText = 'padding:4px 10px;border-radius:8px;background:rgba(20,20,20,0.85);color:#fff;'
      + 'font:600 14px/1.4 ui-sans-serif,system-ui,sans-serif;white-space:pre;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
    chip.textContent = secret && plain ? '•' : label(event);
    keys.appendChild(chip);
    while (keys.children.length > 4) keys.firstChild.remove();
    typing = plain ? chip : null;
    fade(chip);
  };

  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('keydown', onKey, true);
  (document.body || document.documentElement).appendChild(root);
  const raise = () => {
    if (!root.isConnected || typeof root.showPopover !== 'function') return;
    if (root.matches(':popover-open')) root.hidePopover();
    root.showPopover();
  };
  raise();
  const topLayerObserver = new MutationObserver(raise);
  topLayerObserver.observe(document, { subtree: true, attributes: true, attributeFilter: ['open'] });
  const onToggle = (event) => {
    if (event.target !== root && event.newState === 'open') raise();
  };
  document.addEventListener('toggle', onToggle, true);
  document.addEventListener('fullscreenchange', raise);
  window[${JSON.stringify(GLOBAL)}] = {
    async glide(x, y) {
      const from = pointer.style.transform;
      pointer.style.display = 'block';
      pointer.style.transform = position(x, y);
      const to = pointer.style.transform;
      if (from && from !== to) {
        const glide = pointer.animate([{ transform: from }, { transform: to }], {
          duration: ${RECORDING_POINTER_GLIDE_MS}, easing: 'ease-out',
        });
        await glide.finished.catch(() => {});
      }
      return 'null';
    },
    remove() {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
      topLayerObserver.disconnect();
      document.removeEventListener('toggle', onToggle, true);
      document.removeEventListener('fullscreenchange', raise);
      root.remove();
      delete window[${JSON.stringify(GLOBAL)}];
    },
  };
  return 'null';
})()`
}

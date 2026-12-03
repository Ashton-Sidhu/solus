// The canvas runs without network access. React Native owns the controls and draft attachment.
export const draftImageCanvas = `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html,body{height:100%;margin:0;overflow:hidden}
  body{display:grid;place-items:center}
  #image{position:relative;overflow:hidden;border-radius:8px;touch-action:none;-webkit-touch-callout:none;user-select:none}
  img,canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
</style>
<div id="image"><img alt=""><canvas></canvas><canvas></canvas></div>
<script>
  const surface = document.querySelector('#image');
  const image = surface.querySelector('img');
  const canvas = surface.querySelector('canvas');
  const context = canvas.getContext('2d');
  const preview = canvas.nextElementSibling;
  const previewContext = preview.getContext('2d');
  const send = (kind, value) => window.ReactNativeWebView.postMessage(JSON.stringify({kind,value}));
  let tool = 'arrow', color = '#ef4444', gesture, labelPoint;
  let marks = [];
  const history = [];
  const scale = () => canvas.width / surface.clientWidth;
  function fit() {
    if (!image.naturalWidth) return;
    const ratio = Math.min(innerWidth / canvas.width, innerHeight / canvas.height, 1);
    surface.style.width = canvas.width * ratio + 'px';
    surface.style.height = canvas.height * ratio + 'px';
    preview.width = Math.max(1, Math.round(canvas.width * ratio * devicePixelRatio));
    preview.height = Math.max(1, Math.round(canvas.height * ratio * devicePixelRatio));
    previewContext.setTransform(preview.width / canvas.width, 0, 0, preview.height / canvas.height, 0, 0);
    if (gesture) paint(previewContext, gesture);
  }
  function point(event) {
    const bounds = surface.getBoundingClientRect();
    return [
      Math.max(0, Math.min(canvas.width, (event.clientX - bounds.left) / bounds.width * canvas.width)),
      Math.max(0, Math.min(canvas.height, (event.clientY - bounds.top) / bounds.height * canvas.height)),
    ];
  }
  function path(context, mark) {
    const [start, end = start] = mark.points;
    context.beginPath();
    context.moveTo(...start);
    if (mark.kind === 'arrow') {
      const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const head = Math.min(mark.width * 4, Math.hypot(end[0] - start[0], end[1] - start[1]) / 2);
      const wing = (offset) => [end[0] - head * Math.cos(angle + offset), end[1] - head * Math.sin(angle + offset)];
      context.lineTo(...end);
      context.moveTo(...wing(-Math.PI / 6));
      context.lineTo(...end);
      context.lineTo(...wing(Math.PI / 6));
    } else {
      if (mark.points.length === 1) context.lineTo(start[0] + 0.01, start[1]);
      for (let index = 1; index < mark.points.length; index++) context.lineTo(...mark.points[index]);
    }
  }
  // A label is a white note with dark text, as on desktop and web. Its measures are for a 15px font.
  const labelBox = size => ({paddingX: size * 2 / 3, height: size * 2, radius: size * 0.4});
  function paint(context, mark) {
    context.strokeStyle = context.fillStyle = mark.color;
    context.lineCap = context.lineJoin = 'round';
    if (mark.kind === 'text') {
      const {paddingX, height, radius} = labelBox(mark.size);
      const [x, y] = mark.point;
      const pixel = mark.size / 15;
      context.save();
      context.shadowColor = 'rgba(0,0,0,0.18)';
      context.shadowBlur = 6 * pixel;
      context.shadowOffsetY = 2 * pixel;
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.roundRect(x, y, mark.width, height, radius);
      context.fill();
      context.shadowColor = 'transparent';
      context.lineWidth = pixel;
      context.strokeStyle = 'rgba(0,0,0,0.12)';
      context.beginPath();
      context.roundRect(x + pixel / 2, y + pixel / 2, mark.width - pixel, height - pixel, radius);
      context.stroke();
      context.font = '500 ' + mark.size + 'px sans-serif';
      context.textBaseline = 'middle';
      context.fillStyle = '#1c1917';
      context.fillText(mark.text, x + paddingX, y + height / 2, mark.width - paddingX * 2);
      context.restore();
    } else {
      context.lineWidth = mark.width;
      path(context, mark);
      context.stroke();
    }
  }
  function redraw() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    marks.forEach(mark => paint(context, mark));
  }
  function clearPreview() {
    previewContext.clearRect(0, 0, canvas.width, canvas.height);
  }
  function update(next) {
    history.push(marks);
    marks = next;
    redraw();
    send('history', history.length > 0);
  }
  function hit(mark, [x, y]) {
    const tolerance = 10 * scale();
    if (mark.kind === 'text') {
      const [left, top] = mark.point;
      return x >= left - tolerance && x <= left + mark.width + tolerance &&
        y >= top - tolerance && y <= top + labelBox(mark.size).height + tolerance;
    }
    path(context, mark);
    context.lineWidth = mark.width + tolerance * 2;
    return context.isPointInStroke(x, y);
  }
  function startGesture(input, id, position) {
    if (gesture || labelPoint || !image.naturalWidth) return false;
    const anchor = point(position);
    if (tool === 'text') {
      labelPoint = {anchor, size: 15 * scale()};
      send('label');
    } else if (tool === 'erase') {
      const target = marks.slice().reverse().find(mark => hit(mark, anchor));
      if (target) update(marks.filter(mark => mark !== target));
    } else {
      gesture = {input, id, kind: tool, points: [anchor], color, width: 4 * scale()};
      return true;
    }
    return false;
  }
  function moveGesture(position) {
    const end = point(position);
    if (gesture.kind === 'arrow') {
      gesture.points[1] = end;
      clearPreview();
      paint(previewContext, gesture);
    } else {
      paint(previewContext, {...gesture, points: [gesture.points.at(-1), end]});
      gesture.points.push(end);
    }
  }
  function endGesture(position) {
    const mark = gesture;
    gesture = null;
    clearPreview();
    const end = point(position);
    if (mark.kind === 'arrow') {
      mark.points[1] = end;
      if (Math.hypot(end[0] - mark.points[0][0], end[1] - mark.points[0][1]) < mark.width * 1.5) return;
    } else mark.points.push(end);
    update([...marks, mark]);
  }
  function cancelGesture() {
    gesture = null;
    clearPreview();
  }
  const hasTouchEvents = 'ontouchstart' in window;
  surface.onpointerdown = event => {
    if (event.button !== 0 || (hasTouchEvents && event.pointerType === 'touch')) return;
    if (startGesture('pointer', event.pointerId, event)) surface.setPointerCapture(event.pointerId);
  };
  const ownsPointer = event => gesture?.input === 'pointer' && gesture.id === event.pointerId;
  surface.onpointermove = event => {
    if (ownsPointer(event)) moveGesture(event);
  };
  surface.onpointerup = event => {
    if (ownsPointer(event)) endGesture(event);
  };
  surface.onpointercancel = surface.onlostpointercapture = event => {
    if (ownsPointer(event)) cancelGesture();
  };
  if (hasTouchEvents) {
    // Follow the finger directly so drawing does not depend on WebView pointer capture.
    const handleTouch = event => {
      for (let index = 0; index < event.changedTouches.length; index++) {
        const touch = event.changedTouches[index];
        if (touch.touchType === 'stylus') continue;
        if (event.cancelable) event.preventDefault();
        if (event.type === 'touchstart') {
          startGesture('touch', touch.identifier, touch);
        } else if (gesture?.input === 'touch' && gesture.id === touch.identifier) {
          if (event.type === 'touchmove') moveGesture(touch);
          else if (event.type === 'touchend') endGesture(touch);
          else cancelGesture();
        }
      }
    };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      surface.addEventListener(type, handleTouch, {passive: false});
    }
  }
  image.onload = () => {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    fit();
    send('loaded');
  };
  image.onerror = () => send('load-error');
  addEventListener('resize', fit);
  window.editImage = (command, value) => {
    switch (command) {
      case 'load': image.src = value; break;
      case 'tool': tool = value; break;
      case 'color': color = value; break;
      case 'label': {
        if (!labelPoint) break;
        const {anchor, size} = labelPoint;
        labelPoint = undefined;
        const text = value.trim();
        if (!text) break;
        // The text starts at the tap, centered on it vertically.
        const {paddingX, height} = labelBox(size);
        context.font = '500 ' + size + 'px sans-serif';
        const width = Math.min(context.measureText(text).width + paddingX * 2, canvas.width);
        const x = Math.max(0, Math.min(anchor[0] - paddingX, canvas.width - width));
        const y = Math.max(0, Math.min(anchor[1] - height / 2, canvas.height - height));
        update([...marks, {kind: 'text', point: [x,y], size, width, text}]);
        break;
      }
      case 'undo':
        if (history.length) {
          marks = history.pop();
          redraw();
          send('history', history.length > 0);
        }
        break;
      case 'save': {
        try {
          if (!marks.length) { send('unchanged'); break; }
          redraw();
          const output = document.createElement('canvas');
          output.width = canvas.width;
          output.height = canvas.height;
          const composite = output.getContext('2d');
          composite.drawImage(image, 0, 0, output.width, output.height);
          composite.drawImage(canvas, 0, 0);
          const png = output.toDataURL('image/png');
          if (!png.startsWith('data:image/png;base64,')) throw new Error('Could not export image');
          send('saved', png.slice('data:image/png;base64,'.length));
        } catch {
          send('save-error');
        }
        break;
      }
    }
  };
</script>`;

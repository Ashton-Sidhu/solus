// The canvas runs without network access. React Native owns the controls and draft attachment.
export const draftImageCanvas = `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html,body{height:100%;margin:0;overflow:hidden}
  body{display:grid;place-items:center}
  #image{position:relative;overflow:hidden;border-radius:8px;touch-action:none}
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
  function paint(context, mark) {
    context.strokeStyle = context.fillStyle = mark.color;
    context.lineCap = context.lineJoin = 'round';
    if (mark.kind === 'text') {
      context.font = '600 ' + mark.size + 'px sans-serif';
      context.textBaseline = 'top';
      context.lineWidth = mark.size * 0.15;
      context.strokeStyle = mark.color === '#000000' ? '#ffffff' : '#111111';
      context.strokeText(mark.text, ...mark.point, mark.width);
      context.fillText(mark.text, ...mark.point, mark.width);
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
        y >= top - tolerance && y <= top + mark.size + tolerance;
    }
    path(context, mark);
    context.lineWidth = mark.width + tolerance * 2;
    return context.isPointInStroke(x, y);
  }
  surface.onpointerdown = event => {
    if (gesture || labelPoint || event.button !== 0 || !image.naturalWidth) return;
    const anchor = point(event);
    if (tool === 'text') {
      labelPoint = {anchor, color, size: 20 * scale()};
      send('label');
    } else if (tool === 'erase') {
      const target = marks.slice().reverse().find(mark => hit(mark, anchor));
      if (target) update(marks.filter(mark => mark !== target));
    } else {
      surface.setPointerCapture(event.pointerId);
      gesture = {id: event.pointerId, kind: tool, points: [anchor], color, width: 4 * scale()};
    }
  };
  surface.onpointermove = event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const end = point(event);
    if (gesture.kind === 'arrow') {
      gesture.points[1] = end;
      clearPreview();
      paint(previewContext, gesture);
    } else {
      paint(previewContext, {...gesture, points: [gesture.points.at(-1), end]});
      gesture.points.push(end);
    }
  };
  surface.onpointerup = event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const mark = gesture;
    gesture = null;
    clearPreview();
    const end = point(event);
    if (mark.kind === 'arrow') {
      mark.points[1] = end;
      if (Math.hypot(end[0] - mark.points[0][0], end[1] - mark.points[0][1]) < mark.width * 1.5) return;
    } else mark.points.push(end);
    update([...marks, mark]);
  };
  surface.onpointercancel = surface.onlostpointercapture = event => {
    if (gesture?.id === event.pointerId) {
      gesture = null;
      clearPreview();
    }
  };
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
        const {anchor, color, size} = labelPoint;
        labelPoint = undefined;
        const text = value.trim();
        if (!text) break;
        context.font = '600 ' + size + 'px sans-serif';
        const padding = Math.min(size * 0.2, canvas.width / 4, canvas.height / 4);
        const width = Math.min(context.measureText(text).width, canvas.width - padding * 2);
        const x = Math.max(padding, Math.min(anchor[0], canvas.width - width - padding));
        const y = Math.max(padding, Math.min(anchor[1], canvas.height - size - padding));
        update([...marks, {kind: 'text', point: [x,y], color, size, width, text}]);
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

const enabled = process.env.SOLUS_STARTUP_TRACE === '1'

export type StartupPhase =
  | 'main.evaluated'
  | 'app.ready'
  | 'window.created'
  | 'window.shownOnDeadline'
  | 'renderer.domReady'
  | 'renderer.didFinishLoad'
  | 'renderer.ready'
  | 'renderer.mounted'
  | 'core.booted'

export function markStartup(phase: StartupPhase): void {
  if (!enabled) return
  process.stdout.write(`SOLUS_STARTUP ${phase} ${Date.now()} ${performance.now().toFixed(1)}\n`)
}

interface RendererMarks {
  timeOrigin: number
  marks: { name: string; startTime: number }[]
}

export function traceRendererMarks(contents: Electron.WebContents): void {
  if (!enabled) return
  const emitted = new Set<string>()
  const emit = (raw: string) => {
    const { timeOrigin, marks } = JSON.parse(raw) as RendererMarks
    for (const mark of marks) {
      if (emitted.has(mark.name)) continue
      emitted.add(mark.name)
      process.stdout.write(
        `SOLUS_STARTUP ${mark.name} ${Math.round(timeOrigin + mark.startTime)} ${mark.startTime.toFixed(1)}\n`,
      )
    }
  }
  const snapshot = `JSON.stringify({timeOrigin:performance.timeOrigin,marks:performance.getEntriesByType('mark')
    .filter(m=>m.name.startsWith('solus.boot.')).map(m=>({name:m.name,startTime:m.startTime}))})`
  void contents.executeJavaScript(snapshot).then(emit).catch(() => {})
  void contents.executeJavaScript(`new Promise(resolve => {
    if (!performance.getEntriesByName('solus.boot.transcript.requested').length ||
        performance.getEntriesByName('solus.boot.transcript.painted').length) {
      resolve(${snapshot}); return;
    }
    const finish = () => { observer.disconnect(); clearTimeout(timeout); resolve(${snapshot}); };
    const observer = new PerformanceObserver(list => {
      if (list.getEntries().some(mark => mark.name === 'solus.boot.transcript.painted')) finish();
    });
    const timeout = setTimeout(finish, 30000);
    observer.observe({type:'mark', buffered:true});
  })`).then(emit).catch(() => {})
}

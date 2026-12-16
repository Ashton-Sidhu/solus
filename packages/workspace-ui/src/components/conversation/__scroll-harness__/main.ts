import { mount } from 'svelte'
import '../../../index.css'
import Harness from './Harness.svelte'

export function start(config: object = {}): void {
  ;(globalThis as never as { __harnessConfig: object }).__harnessConfig = config
  document.body.innerHTML = ''
  document.body.style.margin = '0'
  mount(Harness, { target: document.body })
}

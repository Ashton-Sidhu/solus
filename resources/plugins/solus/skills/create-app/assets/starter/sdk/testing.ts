import { Layer } from 'effect'
import type { Context } from '@solus/app/backend'
import { Host } from '@solus/app/effect'

export function testHost(bindings: Partial<Context> & Pick<Context, 'caller'>) {
  function required<Service>(key: keyof Context, service: Service | undefined): Service {
    if (service === undefined) throw new Error(`Supply ${key} in the test host for this operation.`)
    return service
  }
  return Layer.succeed(Host, {
    caller: bindings.caller,
    config: bindings.config ?? {},
    secrets: bindings.secrets ?? {},
    tools: bindings.tools ?? {},
    get sql() { return required('sql', bindings.sql) },
    get files() { return required('files', bindings.files) },
    get workflows() { return required('workflows', bindings.workflows) },
    get signals() { return required('signals', bindings.signals) },
    get models() { return required('models', bindings.models) },
  })
}

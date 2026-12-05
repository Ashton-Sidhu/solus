import { resourceFromAttributes } from '@opentelemetry/resources'
import { appVersion } from './platform/paths'

export function otelResource() {
  return resourceFromAttributes({
    'service.name': 'solus',
    'service.version': appVersion(),
  })
}

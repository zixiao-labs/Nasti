import type { DevToolsEvent, DevToolsPluginHook } from '../types.js'

export interface DevToolsObserver {
  readonly active: boolean
  emit(event: DevToolsEvent): void
}

export function tracePluginHook<T>(
  observer: DevToolsObserver | undefined,
  environment: string | undefined,
  plugin: string,
  hook: DevToolsPluginHook,
  id: string,
  run: () => T | Promise<T>,
): T | Promise<T> {
  if (!observer?.active || environment === undefined) return run()
  return (async () => {
    const start = performance.now()
    let outcome: 'handled' | 'no-result' | 'error' = 'error'
    try {
      const result = await run()
      outcome = result == null ? 'no-result' : 'handled'
      return result
    } finally {
      observer.emit({
        type: 'plugin-hook',
        environment,
        plugin,
        hook,
        id,
        outcome,
        durationMs: performance.now() - start,
      })
    }
  })()
}

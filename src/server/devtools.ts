import type { DevToolsEvent, NastiDevTools } from '../types.js'
import type { Logger } from '../core/logger.js'
import type { DevToolsObserver } from '../core/devtools.js'
import type { NastiEnvironment } from '../core/environment.js'

function normalizeListenerError(value: unknown): Error {
  try {
    return value instanceof Error ? value : new Error(String(value))
  } catch {
    return new Error('DevTools listener threw a value that could not be converted to a string')
  }
}

export function createDevTools(
  logger: Logger,
  environments: Record<string, NastiEnvironment>,
  mount: NastiDevTools['mount'],
) {
  const listeners = new Set<(event: DevToolsEvent) => void>()

  const observer: DevToolsObserver = {
    get active() {
      return listeners.size > 0
    },
    emit(event) {
      // Listeners can subscribe or unsubscribe while handling this event.
      const snapshot = [...listeners]
      for (const listener of snapshot) {
        try {
          listener(event)
        } catch (error) {
          try {
            logger.error('[nasti] DevTools event listener failed', {
              error: normalizeListenerError(error),
            })
          } catch {
            // Reporting is best-effort: keep delivering events and preserve hook errors.
          }
        }
      }
    },
  }

  const api: NastiDevTools = {
    mount,
    getSnapshot() {
      return Object.values(environments).map((environment) => ({
        name: environment.name,
        consumer: environment.consumer,
        plugins: environment.plugins.map((plugin) => plugin.name),
        modules: environment.moduleGraph.getModules().map((module) => ({
          id: module.id,
          url: module.url,
          file: module.file,
          type: module.type,
          imports: [...module.importedModules].map((dep) => dep.id),
          importers: [...module.importers].map((importer) => importer.id),
          acceptedHmrDeps: [...module.acceptedHmrDeps].map((dep) => dep.id),
          isSelfAccepting: module.isSelfAccepting,
          transformed: module.transformResult != null,
          lastHMRTimestamp: module.lastHMRTimestamp,
        })),
      }))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }

  return { api, observer, close: () => listeners.clear() }
}

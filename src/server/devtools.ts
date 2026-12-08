import type { DevToolsEvent, NastiDevTools } from '../types.js'
import type { Logger } from '../core/logger.js'
import type { DevToolsObserver } from '../core/devtools.js'
import type { NastiEnvironment } from '../core/environment.js'

export function createDevTools(
  logger: Logger,
  environments: Record<string, NastiEnvironment>,
  mount: NastiDevTools['mount'],
) {
  const listeners = new Set<(event: DevToolsEvent) => void>()

  const observer: DevToolsObserver = {
    get active() { return listeners.size > 0 },
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (error) {
          logger.error('[nasti] DevTools event listener failed', {
            error: error instanceof Error ? error : new Error(String(error)),
          })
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
      return () => { listeners.delete(listener) }
    },
  }

  return { api, observer, close: () => listeners.clear() }
}

import fs from 'node:fs'
import path from 'node:path'

// Preview is a consumer of the server build, never of a client-supplied manifest.
export const START_SERVER_DIR = 'server'
export const START_SERVER_ENTRY = 'server.mjs'
export const START_PREVIEW_MANIFEST = 'nasti-start.json'

export function startManifestPath(outDir: string): string {
  return path.join(outDir, START_SERVER_DIR, START_PREVIEW_MANIFEST)
}

export function isStartOutput(outDir: string): boolean {
  if (fs.existsSync(startManifestPath(outDir))) return true
  // An older client marker cannot authorize an import. Don't serve an old
  // server bundle as static content either.
  if (
    fs.existsSync(path.join(outDir, 'client', START_PREVIEW_MANIFEST)) &&
    fs.existsSync(path.join(outDir, START_SERVER_DIR, START_SERVER_ENTRY))
  ) {
    throw new Error('[nasti:start] Rebuild this legacy Start output before previewing it.')
  }
  return false
}

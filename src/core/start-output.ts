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
  // Neither a legacy marker nor a leftover entry authorizes an import. A
  // partial build can still contain server chunks and maps, so never fall
  // through to serving the whole output directory as a static site.
  if (
    fs.existsSync(path.join(outDir, 'client', START_PREVIEW_MANIFEST)) ||
    fs.existsSync(path.join(outDir, START_SERVER_DIR, START_SERVER_ENTRY))
  ) {
    throw new Error(
      '[nasti:start] Rebuild this legacy or incomplete Start output before previewing it.',
    )
  }
  if (
    path.basename(outDir).toLowerCase() === START_SERVER_DIR &&
    fs.existsSync(path.join(outDir, START_PREVIEW_MANIFEST))
  ) {
    throw new Error('[nasti:start] Use the Start output root, not its server directory.')
  }
  return false
}

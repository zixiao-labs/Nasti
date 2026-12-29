import fs from 'node:fs'
import path from 'node:path'
import { isSensitiveDevPath, isUnderRoot } from '../server/fs-allow.js'
import {
  isStartOutput,
  START_PREVIEW_MANIFEST,
  START_SERVER_DIR,
  START_SERVER_ENTRY,
} from './start-output.js'

const PUBLIC_MANIFEST = '.nasti-public.json'

/** Build bookkeeping and Preview's executable inputs never belong to public/. */
function isReserved(name: string): boolean {
  const parts = name.toLowerCase().split('/')
  const file = parts.at(-1)
  return (
    file === PUBLIC_MANIFEST ||
    file === START_PREVIEW_MANIFEST ||
    (parts.at(-2) === START_SERVER_DIR && file === START_SERVER_ENTRY)
  )
}

/** Both public lookups and retained-output cleanup must reject links at every level. */
function regularFile(dir: string, name: string) {
  if (name.includes('\0') || (process.platform === 'win32' && /[\\:]/.test(name))) return
  const parts = name.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return
  let file = dir
  for (const part of parts) {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) return
    file = path.join(file, part)
  }
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (stat?.isFile()) return stat
}

/** A public URL is relative to the site root, not the source HTML's directory. */
export function isPublicFile(root: string, url: string): boolean {
  try {
    const name = decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(/^\/|^\.\//, '')
    if (/[\\:?#]/.test(name) || isSensitiveDevPath(name) || isReserved(name)) return false
    return !!regularFile(path.join(root, 'public'), name)
  } catch {
    // Invalid encodings, oversized URL segments and inaccessible files are not public.
    return false
  }
}

/** Check before emptyOutDir can remove the source, not just before copying. */
export function assertPublicOutput(root: string, outDir: string): void {
  const dir = path.join(root, 'public')
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return
  // An absolute outDir may use a different spelling of the same root (e.g.
  // /var vs /private/var), or pass through a symlink to the source.
  const source = fs.realpathSync.native(dir)
  const output = fs.existsSync(outDir) ? fs.realpathSync.native(outDir) : outDir
  if (
    source === output ||
    isUnderRoot(source, output) ||
    isUnderRoot(output, source) ||
    isUnderRoot(outDir, dir)
  ) {
    throw new Error(`[nasti] build.outDir must not overlap public/: ${outDir}`)
  }
}

// Record the copy before generated output can replace it. A replacement or an
// in-place edit relinquishes ownership without reading large assets a second time.
function copyStamp(stat: fs.BigIntStats): string {
  return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
}

/** Copy before writing generated output so entries and manifests take precedence. */
export function copyPublicDir(root: string, outDir: string): void {
  const source = path.join(root, 'public')
  const manifest = path.join(outDir, PUBLIC_MANIFEST)
  // Mixing a retained Start build with a static output would leave its server
  // active and allow public files to replace modules imported by that server.
  if (
    isStartOutput(outDir) ||
    (path.basename(outDir).toLowerCase() === START_SERVER_DIR &&
      fs.existsSync(path.join(outDir, START_PREVIEW_MANIFEST)))
  ) {
    throw new Error(`[nasti] Cannot reuse Start output for a client build: ${outDir}`)
  }

  // A retained directory may contain unrelated files. Only retire our own
  // unchanged copies, including when the entire public/ directory disappeared.
  const hasManifest = !!regularFile(outDir, PUBLIC_MANIFEST)
  if (hasManifest) {
    const previous = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    if (previous?.version !== 1 || !previous.files) {
      throw new Error(`[nasti] Invalid public file manifest: ${manifest}`)
    }
    for (const [name, stamp] of Object.entries(previous.files)) {
      if (isReserved(name) || regularFile(source, name)) continue
      const stat = regularFile(outDir, name)
      if (stat && copyStamp(stat) === stamp) fs.unlinkSync(path.join(outDir, name))
    }
  }

  const copied: string[] = []
  if (fs.lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    fs.cpSync(source, outDir, {
      recursive: true,
      filter(file, target) {
        const stat = fs.lstatSync(file)
        if (!stat.isDirectory() && !stat.isFile()) return false
        const name = path.relative(source, file).split(path.sep).join('/')
        if (isSensitiveDevPath(name) || isReserved(name)) return false
        // emptyOutDir:false may leave links pointing outside the output directory.
        if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
          throw new Error(`[nasti] public/ output cannot traverse a symlink: ${target}`)
        }
        if (stat.isFile()) copied.push(name)
        return true
      },
    })
  }
  if (hasManifest) fs.unlinkSync(manifest)
  if (copied.length) {
    const files = Object.fromEntries(
      copied.map((name) => [
        name,
        copyStamp(fs.lstatSync(path.join(outDir, name), { bigint: true })),
      ]),
    )
    fs.writeFileSync(manifest, JSON.stringify({ version: 1, files }), { flag: 'wx' })
  }
}

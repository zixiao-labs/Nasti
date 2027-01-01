import fs from 'node:fs'
import path from 'node:path'
import { isSensitiveDevPath } from '../server/fs-allow.js'
import {
  isStartOutput,
  START_PREVIEW_MANIFEST,
  START_SERVER_DIR,
  START_SERVER_ENTRY,
} from './start-output.js'

const PUBLIC_MANIFEST = '.nasti-public.json'
const PUBLIC_STAGING = '.nasti-public.tmp'

/** Build bookkeeping and Preview's executable inputs never belong to public/. */
function isReserved(name: string): boolean {
  const parts = name.toLowerCase().split('/')
  const file = parts.at(-1)
  return (
    file === PUBLIC_MANIFEST ||
    parts.includes(PUBLIC_STAGING) ||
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

export function decodeUrlPath(url: string): string {
  try {
    return decodeURIComponent(url.split(/[?#]/, 1)[0])
  } catch {
    return ''
  }
}

/** A public URL is relative to the site root, not the source HTML's directory. */
export function isPublicFile(root: string, url: string): boolean {
  return isPublicPath(root, decodeUrlPath(url))
}

/** Use the same decoded pathname for routing and lookup, including literal '%' filenames. */
export function isPublicPath(root: string, pathname: string): boolean {
  try {
    const name = pathname.replace(/^\/|^\.\//, '')
    if (/[\\:?#]/.test(name) || isSensitiveDevPath(name) || isReserved(name)) return false
    return !!regularFile(path.join(root, 'public'), name)
  } catch {
    // Oversized URL segments and inaccessible files are not public.
    return false
  }
}

/** A missing public/ is optional. A linked root would silently drop the whole tree. */
export function checkPublicSource(root: string): boolean {
  const dir = path.join(root, 'public')
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) {
    throw new Error(`[nasti] public/ source cannot be a symlink: ${dir}`)
  }
  return !!stat?.isDirectory()
}

/** Inclusive containment for output cleanup. `..cache` is a child, not `..`. */
export function containsPath(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

// Resolve aliases even when the last few output directories don't exist yet.
function realOutputPath(dir: string): string {
  const parent = path.dirname(dir)
  if (parent === dir || fs.existsSync(dir)) return fs.realpathSync.native(dir)
  return path.join(realOutputPath(parent), path.basename(dir))
}

/** Check before emptyOutDir can remove the source, not just before copying. */
export function assertPublicOutput(root: string, outDir: string): void {
  checkPublicSource(root)
  const dir = path.join(root, 'public')
  const source = realOutputPath(dir)
  const output = realOutputPath(outDir)
  if (
    containsPath(dir, outDir) ||
    containsPath(outDir, dir) ||
    containsPath(source, output) ||
    containsPath(output, source)
  ) {
    throw new Error(`[nasti] build.outDir must not overlap public/: ${outDir}`)
  }
}

// Record the copy before generated output can replace it. A replacement or an
// in-place edit relinquishes ownership without reading large assets a second time.
function copyStamp(stat: fs.BigIntStats): string {
  return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
}

function removePublicCopy(outDir: string, name: string): void {
  fs.unlinkSync(path.join(outDir, name))
  // A former directory may now be a public file. Only prune the removed
  // copy's ancestors, stopping as soon as another file still needs one.
  for (let dir = path.dirname(name); dir !== '.'; dir = path.dirname(dir)) {
    try {
      fs.rmdirSync(path.join(outDir, dir))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOTEMPTY' || code === 'EEXIST') break
      throw error
    }
  }
}

/** A killed process or failed manifest commit leaves an untrusted partial output. */
export function assertPublicCopyComplete(outDir: string): void {
  if (fs.lstatSync(path.join(outDir, PUBLIC_STAGING), { throwIfNoEntry: false })) {
    throw new Error(
      `[nasti] Unfinished public copy. Rebuild in a clean output directory: ${outDir}`,
    )
  }
}

function copyTree(
  source: string,
  outDir: string,
  staging: string,
  files: Map<string, string>,
  prefix = '',
): void {
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const isDirectory = entry.isDirectory()
    if (!isDirectory && !entry.isFile()) continue
    const name = prefix + entry.name
    if (isSensitiveDevPath(name) || isReserved(name)) continue
    const file = path.join(source, entry.name)
    const target = path.join(outDir, entry.name)
    if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`[nasti] public/ output cannot traverse a symlink: ${target}`)
    }
    // Narrow the race between enumeration and use without following a replacement link.
    const current = fs.lstatSync(file)
    if (isDirectory ? !current.isDirectory() : !current.isFile()) {
      throw new Error(`[nasti] public/ source changed during copy: ${file}`)
    }
    if (isDirectory) {
      fs.mkdirSync(target, { recursive: true })
      copyTree(file, target, staging, files, `${name}/`)
    } else {
      // Never truncate a retained file (or a hard link) on a failed copy.
      const pending = path.join(staging, 'asset')
      fs.copyFileSync(file, pending, fs.constants.COPYFILE_EXCL)
      fs.renameSync(pending, target)
      files.set(name, copyStamp(fs.lstatSync(target, { bigint: true })))
    }
  }
}

/** Copy before writing generated output so entries and manifests take precedence. */
export function copyPublicDir(root: string, outDir: string): void {
  const source = path.join(root, 'public')
  const manifest = path.join(outDir, PUBLIC_MANIFEST)
  const staging = path.join(outDir, PUBLIC_STAGING)
  // Mixing a retained Start build with a static output would leave its server
  // active and allow public files to replace modules imported by that server.
  if (isStartOutput(outDir)) {
    throw new Error(`[nasti] Cannot reuse Start output for a client build: ${outDir}`)
  }

  assertPublicCopyComplete(outDir)
  const hasSource = checkPublicSource(root)
  const prior = fs.lstatSync(manifest, { throwIfNoEntry: false })
  if (!hasSource && !prior) return
  if (fs.lstatSync(outDir).isSymbolicLink() || prior?.isSymbolicLink()) {
    throw new Error(`[nasti] public/ output cannot traverse a symlink: ${outDir}`)
  }

  // A retained directory may contain unrelated files. Only retire our own
  // unchanged copies, including when the entire public/ directory disappeared.
  const files = new Map<string, string>()
  if (prior) {
    if (!prior.isFile()) throw new Error(`[nasti] Invalid public file manifest: ${manifest}`)
    const previous = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    if (
      previous?.version !== 1 ||
      !previous.files ||
      typeof previous.files !== 'object' ||
      Array.isArray(previous.files)
    ) {
      throw new Error(`[nasti] Invalid public file manifest: ${manifest}`)
    }
    for (const [name, stamp] of Object.entries(previous.files)) {
      if (isReserved(name)) continue
      const stat = regularFile(outDir, name)
      if (!stat || copyStamp(stat) !== stamp) continue
      if (regularFile(source, name)) files.set(name, stamp)
      else removePublicCopy(outDir, name)
    }
  }

  // A normal copy error still commits the completed files and untouched earlier
  // copies. A killed process or failed manifest write leaves staging as a guard.
  fs.mkdirSync(staging)
  try {
    if (hasSource) copyTree(source, outDir, staging, files)
  } finally {
    if (files.size) {
      const pending = path.join(staging, 'manifest')
      fs.writeFileSync(pending, JSON.stringify({ version: 1, files: Object.fromEntries(files) }), {
        flag: 'wx',
      })
      fs.renameSync(pending, manifest)
    } else if (prior) {
      fs.unlinkSync(manifest)
    }
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

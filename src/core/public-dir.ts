import fs from 'node:fs'
import path from 'node:path'
import { isSensitiveDevPath, isUnderRoot } from '../server/fs-allow.js'

/** A public URL is relative to the site root, not the source HTML's directory. */
export function isPublicFile(root: string, url: string): boolean {
  try {
    const name = decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(/^\/|^\.\//, '')
    if (!name || /[\\:?#\0]/.test(name) || isSensitiveDevPath(name)) return false
    const parts = name.split('/')
    if (parts.some((part) => !part || part === '.' || part === '..')) return false

    // Match the copy policy: neither public itself nor a path below it may be a link.
    let file = path.join(root, 'public')
    for (const part of parts) {
      if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) return false
      file = path.join(file, part)
    }
    return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ?? false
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

/** Copy before writing generated output so entries and manifests take precedence. */
export function copyPublicDir(root: string, outDir: string): void {
  const source = path.join(root, 'public')
  if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) return
  fs.cpSync(source, outDir, {
    recursive: true,
    filter(file, target) {
      const stat = fs.lstatSync(file)
      if (!stat.isDirectory() && !stat.isFile()) return false
      if (isSensitiveDevPath(path.relative(source, file))) return false
      // emptyOutDir:false may leave links pointing outside the output directory.
      if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error(`[nasti] public/ output cannot traverse a symlink: ${target}`)
      }
      return true
    },
  })
}

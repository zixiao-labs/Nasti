// Filesystem allowlist helpers for the dev server.
//
// pnpm (and yarn/npm) workspaces link packages into node_modules as symlinks
// whose realpath sits *outside* the app root (e.g. apps/web → packages/ui).
// Several paths need to treat those linked roots as first-class:
//   - `/@modules/...?id=` security checks (otherwise transitive workspace
//     deps 404 after realpath leaves node_modules)
//   - chokidar watch targets (otherwise edits in packages/* never HMR)
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'rolldown'

/** True when `abs` is a real file/dir strictly inside `root` (not root itself). */
export function isUnderRoot(abs: string, root: string): boolean {
  const rel = path.relative(root, abs)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

// Check both the requested name and the real target, including on case-insensitive
// filesystems. Neither a package link nor a module graph edge overrides a denial.
export function isSensitiveDevPath(file: string): boolean {
  return /(?:^|[/\\])(?:\.git|\.env(?:\.[^/\\]*)?|\.npmrc|\.yarnrc(?:\.yml)?)(?:[/\\]|$)|\.(?:crt|pem|key|p12|pfx|cer|der)$/i.test(file)
}

/** Only hand canonical, authorized regular files to loaders. Missing files fail closed. */
export function resolveDevFile(file: string, root: string): string | null {
  // File IDs are later interpreted by plugins as filename[?query][#hash].
  if (!path.isAbsolute(file) || /[?#\0]/.test(file) || isSensitiveDevPath(file)) return null
  // Do not probe network/device paths or NTFS alternate streams from a URL.
  if (process.platform === 'win32' && !/^[a-z]:[/\\][^:]*$/i.test(file)) return null
  try {
    const real = fs.realpathSync.native(file)
    if (/[?#]/.test(real)) return null
    return isAllowedDevModulePath(real, root) && fs.statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

/** The entry check alone doesn't cover relative imports in a dependency or
 * lazy chunk. Run before loaders, leaving non-file virtual IDs to their owners. */
export function devFileAccessPlugin(root: string): Plugin {
  return {
    name: 'nasti:dev-file-access',
    load: {
      order: 'pre',
      handler(id) {
        const file = id.split(/[?#]/, 1)[0]
        if (path.isAbsolute(file) && fs.existsSync(file) && !resolveDevFile(file, root)) {
          throw new Error('[nasti] Dependency is outside the allowed filesystem paths')
        }
        return null
      },
    },
  }
}

const NM = `${path.sep}node_modules${path.sep}`
const PNPM_PACKAGE_RE = /[/\\]\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+$/

/**
 * Walk `node_modules` from `projectRoot` (and nested package roots) following
 * symlinks. Return real paths of packages that live *outside* the project root
 * and outside any `node_modules` tree — i.e. workspace / `file:` linked
 * packages. Regular pnpm store entries (under `.pnpm/.../node_modules/`) are
 * skipped by default: they are not user-editable watch targets. Serving can
 * opt into exact reachable store package roots with includeNodeModules, without
 * allowing arbitrary paths merely because they contain a node_modules segment.
 */
export function discoverLinkedPackageRoots(
  projectRoot: string,
  maxDepth = 4,
  includeNodeModules = false,
): string[] {
  const results: string[] = []
  const seenReal = new Set<string>()
  const queued = new Set<string>([projectRoot])
  const queue: string[] = [projectRoot]

  for (let depth = 0; depth < maxDepth && queue.length > 0; depth++) {
    const levelCount = queue.length
    for (let i = 0; i < levelCount; i++) {
      const dir = queue.shift()!
      const nm = path.join(dir, 'node_modules')
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(nm, { withFileTypes: true })
      } catch {
        continue
      }

      for (const ent of entries) {
        // Skip pnpm / yarn internals and bins — walking `.pnpm` would explode
        // into the whole store without finding additional workspace roots.
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue

        const pkgNames = ent.name.startsWith('@')
          ? listScopedPackages(nm, ent.name)
          : [ent.name]

        for (const pkgName of pkgNames) {
          const pkgPath = path.join(nm, pkgName)
          let real: string
          try {
            real = fs.realpathSync(pkgPath)
          } catch {
            continue
          }
          if (seenReal.has(real)) continue
          seenReal.add(real)

          // Always enqueue so transitive workspace deps (A → B, app only
          // depends on A) are discovered via A's own node_modules.
          if (!queued.has(real)) {
            queued.add(real)
            queue.push(real)
          }
          if (includeNodeModules && PNPM_PACKAGE_RE.test(real)) {
            // pnpm installs a package's dependencies beside its real directory,
            // in .pnpm/<snapshot>/node_modules, not inside <package>/node_modules.
            const snapshot = real.slice(0, real.lastIndexOf(NM))
            if (!queued.has(snapshot)) {
              queued.add(snapshot)
              queue.push(snapshot)
            }
          }

          if (
            real !== projectRoot &&
            !isUnderRoot(real, projectRoot) &&
            (includeNodeModules || !real.includes(NM))
          ) {
            results.push(real)
          }
        }
      }
    }
  }

  return results
}

function listScopedPackages(nm: string, scope: string): string[] {
  try {
    return fs
      .readdirSync(path.join(nm, scope))
      .filter((name) => !name.startsWith('.'))
      .map((name) => path.join(scope, name))
  } catch {
    return []
  }
}

const linkedRootsCache = new Map<string, { roots: string[]; mtimeMs: number }>()

/**
 * Cached discovery, invalidated when root/node_modules mtime changes.
 * Serving may include reachable pnpm store packages; watching must exclude them.
 */
export function getLinkedPackageRoots(projectRoot: string, includeNodeModules = false): string[] {
  let mtimeMs = 0
  try {
    mtimeMs = fs.statSync(path.join(projectRoot, 'node_modules')).mtimeMs
  } catch {
    mtimeMs = 0
  }
  const key = `${projectRoot}\0${includeNodeModules}`
  const cached = linkedRootsCache.get(key)
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached.roots
  }
  const roots = discoverLinkedPackageRoots(projectRoot, 4, includeNodeModules)
  linkedRootsCache.set(key, { roots, mtimeMs })
  return roots
}

/**
 * Clear the linked-roots cache. Call from the file watcher when any
 * `node_modules` tree changes (including nested ones under linked packages).
 */
export function clearLinkedPackageRootsCache(): void {
  linkedRootsCache.clear()
}

/**
 * Whether a realpath'd absolute file may be served by the dev server.
 *
 * Allowed:
 *   1. under the project root (includes the app's own `node_modules`)
 *   2. under a `node_modules` directory on the walk up from the project root
 *      (monorepo-hoisted stores such as `<repo>/node_modules/.pnpm/...`)
 *   3. under a package reachable from the project's node_modules tree, including
 *      workspace / file: links and pnpm packages in an external store
 *
 * A forged path that merely contains a `node_modules` segment under an
 * unrelated directory (e.g. `/tmp/other/node_modules/x`) is rejected.
 */
export function isAllowedDevModulePath(realId: string, projectRoot: string): boolean {
  if (isSensitiveDevPath(realId)) return false
  if (realId === projectRoot || isUnderRoot(realId, projectRoot)) return true
  for (const pkgRoot of getLinkedPackageRoots(projectRoot, true)) {
    if (realId === pkgRoot || realId.startsWith(pkgRoot + path.sep)) return true
  }
  // Monorepo hoist: allow `<ancestor>/node_modules/...` while walking up from root.
  let dir = projectRoot
  for (;;) {
    const nm = path.join(dir, 'node_modules')
    if (realId === nm || realId.startsWith(nm + path.sep)) return true
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return false
}

/**
 * Walk up from `file` looking for the nearest directory with a package.json
 * that has a `name` field (a package root).
 */
export function findNearestPackageRoot(file: string): string | null {
  let dir = path.dirname(file)
  for (;;) {
    const pkgJson = path.join(dir, 'package.json')
    if (fs.existsSync(pkgJson)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf-8'))
        if (typeof pkg?.name === 'string' && pkg.name) return dir
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

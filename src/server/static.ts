import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import sirv from 'sirv'
import { readHtmlFile } from '../plugins/html.js'
import { isPublicFile } from '../core/public-dir.js'
import { isSensitiveDevPath, isUnderRoot, resolveDevFile } from './fs-allow.js'

/** Static HTML pages in public/ must reach the static handler, not the SPA fallback. */
export function isAppHtml(root: string, pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    (pathname.endsWith('.html') && !isPublicFile(root, pathname))
  )
}

export async function readDevHtml(root: string, html = 'index.html'): Promise<string | null> {
  const file = resolveDevFile(path.resolve(root, html), root)
  return file ? readHtmlFile(root, file) : null
}

/** Keep sirv's range, MIME and ETag handling, but select and authorize the exact
 * file first. In particular, a public/ symlink must not expose application code. */
export function serveDevStatic(root: string, publicOnly = false) {
  const project = fs.realpathSync.native(root)
  const mount = publicOnly ? path.join(project, 'public') : project
  const serve = sirv(mount, { dev: true, etag: true, extensions: [] })
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    let pathname: string
    try {
      pathname = decodeURIComponent((req.url ?? '/').split(/[?#]/, 1)[0])
    } catch {
      return next()
    }
    if (
      !pathname.startsWith('/') ||
      /[\\\0?#]/.test(pathname) ||
      pathname.split('/').includes('..') ||
      pathname.startsWith('/@modules/') ||
      pathname.startsWith('/@fs/') ||
      isSensitiveDevPath(pathname)
    )
      return next()

    const target = path.resolve(mount, '.' + pathname)
    for (const ext of ['', '.html', '.htm']) {
      for (const file of [target + ext, path.join(target, 'index' + ext)]) {
        if (!isUnderRoot(file, mount) || !fs.existsSync(file)) continue
        const real = resolveDevFile(file, project)
        if (!real || !isUnderRoot(real, mount)) continue
        const relative = path.relative(mount, real).split(path.sep).join('/')
        if (/[\\?#]/.test(relative)) return next()
        const original = req.url
        try {
          req.url = '/' + encodeURI(relative)
          return serve(req, res)
        } finally {
          req.url = original
        }
      }
    }
    next()
  }
}

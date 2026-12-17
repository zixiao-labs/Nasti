import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BindingPatchResponse, DevEngine } from 'rolldown/experimental'

const MAX_QUERY_BYTES = 256 * 1024
const MAX_PENDING = 64
const TOKEN_TTL = 30_000

/** Both HMR and lazy imports use the default Rolldown runtime's pull protocol. */
export function createPatchHandler(engine: DevEngine) {
  // A long query arrives in a POST just before import() requests its token.
  // Bound both the size and lifetime of unclaimed queries, per engine.
  const pending = new Map<string, { query: string; expires: number }>()

  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const store = url.pathname === '/__rolldown_hmr_have'
    if (!store && url.pathname !== '/__rolldown_hmr_patch.js') return false
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const method = store ? 'POST' : 'GET'
    if (req.method !== method) {
      res.writeHead(405, { Allow: method }).end()
      return true
    }

    if (store) {
      if (req.headers['content-type'] !== 'application/x-rolldown-hmr-have') {
        res.writeHead(415).end()
        return true
      }
      const chunks: Buffer[] = []
      let bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > MAX_QUERY_BYTES) {
          res.writeHead(413).end()
          return true
        }
        chunks.push(chunk)
      }
      const token = randomUUID()
      pending.set(token, {
        query: Buffer.concat(chunks).toString(),
        expires: Date.now() + TOKEN_TTL,
      })
      if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value!)
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end(token)
      return true
    }

    // Pass the original encoded sets and nonce through unchanged. Only Rolldown
    // maps session numbers to modules; no request parameter is a filesystem ID.
    const token = url.searchParams.get('t')
    let query: string | undefined = url.search.slice(1)
    if (token !== null) {
      const item = pending.get(token)
      pending.delete(token)
      query = item && item.expires > Date.now() ? item.query : undefined
    }
    const result =
      query === undefined
        ? { type: 'Reload' as const, reason: 'Unknown or expired HMR token' }
        : await engine.renderPatch(query)
    res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(patchModule(result))
    return true
  }
}

function patchModule(result: BindingPatchResponse): string {
  // A rejected import only rejects the caller's promise. A stale client needs
  // an executable reload response; compilation errors instead propagate as 500.
  if (result.type === 'Reload') {
    return `__rolldown_runtime__.reloadNeeded(${JSON.stringify(result.reason)});\nexport {}`
  }
  const map = result.sourcemap
    ? `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(result.sourcemap).toString('base64')}`
    : ''
  return result.code + '\n;export {}' + map
}

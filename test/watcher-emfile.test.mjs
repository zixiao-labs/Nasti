import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

for (const phase of ['startup', 'growth']) {
  test(`macOS: watch survives a low fd limit during ${phase}`, {
    skip: process.platform !== 'darwin',
  }, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nasti-emfile-'))
    t.after(() => fs.rm(root, { recursive: true, force: true }))
    const batch = path.join(root, 'batch')
    await fs.mkdir(batch)
    for (let i = 0; i < 550; i++) await fs.writeFile(path.join(batch, `${i}.js`), '')
    const project = path.join(root, 'project')
    await fs.mkdir(project)
    if (phase === 'startup') await fs.rename(batch, path.join(project, 'src'))

    // Limit only the child. A normal exit also checks that close releases watches.
    const env = { ...process.env }
    delete env.CHOKIDAR_USEPOLLING
    delete env.CHOKIDAR_INTERVAL
    const result = spawnSync('/bin/sh', ['-c', 'ulimit -n 128 && exec "$@"', 'sh',
      process.execPath, '--input-type=module', '-e', `
        import { createServer } from './dist/index.js'
        import fs from 'node:fs/promises'
        import path from 'node:path'
        import { setTimeout as delay } from 'node:timers/promises'
        const [root, batch] = process.argv.slice(1)
        const src = path.join(root, 'src')
        const server = await createServer({ root, configFile: false, server: { hmr: false } })
        try {
          if (batch) await fs.rename(batch, src)
          while (server.watcher.getWatched()[src]?.length !== 550) await delay(20)
          const file = path.join(src, '549.js')
          const changed = new Promise(resolve => server.watcher.on('change', name => {
            if (name === file) resolve()
          }))
          await fs.writeFile(file, 'export default 1')
          await changed
        } finally {
          await server.close()
        }
      `, project, phase === 'growth' ? batch : ''],
    { encoding: 'utf8', timeout: 15000, env })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
  })
}

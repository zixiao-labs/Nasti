import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Worker } from 'node:worker_threads'

test(
  'macOS: workers use a lightweight file limit probe or inherit the parent result',
  {
    skip: process.platform !== 'darwin',
  },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nasti-worker-limit-'))
    t.after(() => fs.rm(root, { recursive: true, force: true }))
    const env = { ...process.env }
    delete env.CHOKIDAR_USEPOLLING
    async function checkWorker({ override, denySpawn = false } = {}) {
      const worker = new Worker(
        `
      const { parentPort, workerData } = require('node:worker_threads')
      const cp = require('node:child_process')
      const exec = cp.execFileSync
      let probes = 0, reports = 0
      cp.execFileSync = (...args) => {
        probes++
        if (workerData.denySpawn) throw new Error('denied')
        return exec(...args)
      }
      process.report.getReport = () => {
        reports++
        return { userLimits: { open_files: { soft: 1024 } } }
      }
      const { createServer } = require('./dist/index.cjs')
      async function run() {
        const config = { root: workerData.root, configFile: false, server: { hmr: false } }
        const first = await createServer(config)
        const polling = first.watcher.options.usePolling
        await first.close()
        const second = await createServer(config)
        await second.close()
        parentPort.postMessage({ polling, probes, reports })
      }
      run()
    `,
        {
          eval: true,
          workerData: { root, denySpawn },
          env: override === undefined ? env : { ...env, CHOKIDAR_USEPOLLING: override },
        },
      )
      let result
      worker.on('message', (value) => {
        result = value
      })
      const [status] = await once(worker, 'exit')
      assert.equal(status, 0)
      return result
    }

    // One-shot runners may only load Nasti inside workers.
    const polling = Number(process.report.getReport().userLimits.open_files.soft) <= 1024
    assert.deepEqual(await checkWorker(), { polling, probes: 1, reports: 0 })
    assert.deepEqual(await checkWorker({ denySpawn: true }), {
      polling: true,
      probes: 1,
      reports: 1,
    })
    assert.deepEqual(await checkWorker({ override: '0' }), {
      polling: false,
      probes: 0,
      reports: 0,
    })

    // A parent server should seed later workers, even across ESM/CJS entries.
    const { createServer } = await import('../dist/index.js')
    const original = process.env.CHOKIDAR_USEPOLLING
    delete process.env.CHOKIDAR_USEPOLLING
    try {
      const server = await createServer({ root, configFile: false, server: { hmr: false } })
      await server.close()
    } finally {
      if (original !== undefined) process.env.CHOKIDAR_USEPOLLING = original
    }
    assert.deepEqual(await checkWorker(), { polling, probes: 0, reports: 0 })
    const override = polling ? '0' : '1'
    assert.deepEqual(await checkWorker({ override }), { polling: !polling, probes: 0, reports: 0 })
  },
)

for (const phase of ['startup', 'growth']) {
  test(
    `macOS: watch survives a low fd limit during ${phase}`,
    {
      skip: process.platform !== 'darwin',
    },
    async (t) => {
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
      const result = spawnSync(
        '/bin/sh',
        [
          '-c',
          'ulimit -n 128 && exec "$@"',
          'sh',
          process.execPath,
          '--input-type=module',
          '-e',
          `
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
      `,
          project,
          phase === 'growth' ? batch : '',
        ],
        { encoding: 'utf8', timeout: 15000, env },
      )
      assert.ifError(result.error)
      assert.equal(result.status, 0, result.stderr)
    },
  )
}

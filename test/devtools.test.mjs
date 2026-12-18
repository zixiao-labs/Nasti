import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createLogger, createServer } from '../dist/index.js'

test(
  'DevTools exposes detached per-environment graphs and observes plugin hooks and HMR',
  { timeout: 10000 },
  async (t) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-devtools-')))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const main = path.join(root, 'main.js')
    const dep = path.join(root, 'dep.js')
    fs.writeFileSync(
      main,
      `
    import { value } from './dep.js'
    export const valueFromDep = value
    if (import.meta.hot) import.meta.hot.accept('./dep.js', () => {})
  `,
    )
    fs.writeFileSync(dep, 'export const value = 1')
    fs.writeFileSync(path.join(root, 'fail.js'), 'export const unused = 0')
    const events = []
    const loggedErrors = []
    const hookFailure = new Error('failed transform')
    const customLogger = {
      ...createLogger('silent'),
      error(message, options) {
        if (message !== '[nasti] DevTools event listener failed') return
        loggedErrors.push(options.error)
        if (options.error.message !== 'broken inspector') throw new Error('broken logger')
      },
    }
    const server = await createServer({
      root,
      logLevel: 'silent',
      customLogger,
      server: { port: 0, host: '127.0.0.1' },
      plugins: [
        {
          name: 'fixture:inspector',
          configureServer({ devtools }) {
            // Observers cannot change a hook result or prevent other observers.
            devtools.subscribe(() => {
              throw new Error('broken inspector')
            })
            devtools.subscribe(() => {
              throw Object.create(null)
            })
          },
          resolveId(source) {
            if (source === 'virtual:inspect') return '\0virtual:inspect'
          },
          load(id) {
            if (id === '\0virtual:inspect') return 'export const inspected = true'
          },
          transform(code, id) {
            if (id === main) return code + '\nexport const marker = true'
            if (path.basename(id) === 'fail.js') throw hookFailure
          },
        },
      ],
    })
    t.after(() => server.close())
    await server.listen(0)
    const stop = server.devtools.subscribe((event) => events.push(event))

    assert.equal(
      (await fetch(`http://127.0.0.1:${server.httpServer.address().port}/__nasti_devtools`)).status,
      404,
    )
    assert.match((await server.transformRequest('/@modules/virtual:inspect')).code, /inspected/)
    assert.match((await server.transformRequest('/main.js')).code, /marker/)
    await server.transformRequest('/dep.js')
    await server.transformEnvironmentRequest('ssr', '/main.js')
    await assert.rejects(server.transformRequest('/fail.js'), (error) => error === hookFailure)
    assert.deepEqual(
      loggedErrors.slice(0, 2).map((error) => error.message),
      [
        'broken inspector',
        'DevTools listener threw a value that could not be converted to a string',
      ],
    )

    const traced = events.filter(
      ({ type, plugin }) => type === 'plugin-hook' && plugin === 'fixture:inspector',
    )
    for (const [environment, hook, id, outcome] of [
      ['client', 'resolveId', 'virtual:inspect', 'handled'],
      ['client', 'load', '\0virtual:inspect', 'handled'],
      ['client', 'transform', main, 'handled'],
      ['client', 'transform', dep, 'no-result'],
      ['client', 'transform', path.join(root, 'fail.js'), 'error'],
      ['ssr', 'transform', main, 'handled'],
    ]) {
      assert.ok(
        traced.some(
          (event) =>
            event.environment === environment &&
            event.hook === hook &&
            event.id === id &&
            event.outcome === outcome &&
            event.durationMs >= 0,
        ),
        `${environment}:${hook}:${id}`,
      )
    }

    const snapshot = server.devtools.getSnapshot()
    const client = snapshot.find(({ name }) => name === 'client')
    const ssr = snapshot.find(({ name }) => name === 'ssr')
    assert.ok(client.plugins.includes('fixture:inspector'))
    const entry = client.modules.find(({ url }) => url === '/main.js')
    const dependency = client.modules.find(({ url }) => url === '/dep.js')
    assert.deepEqual(new Set(entry.imports), new Set([dependency.id, '/@nasti/client']))
    assert.deepEqual(entry.acceptedHmrDeps, [dependency.id])
    assert.deepEqual(dependency.importers, [entry.id])
    assert.ok(ssr.modules.some(({ file }) => file === main))
    assert.equal(dependency.transformed, true)
    assert.doesNotMatch(JSON.stringify(snapshot), /export const/)

    const updated = new Promise((resolve) => {
      const unsubscribe = server.devtools.subscribe((event) => {
        if (event.type !== 'hmr' || event.payload.type !== 'update') return
        unsubscribe()
        resolve(event.payload)
      })
    })
    await server.watcher.unwatch(root)
    fs.writeFileSync(dep, 'export const value = 2')
    server.watcher.emit('change', dep)
    const payload = await updated
    assert.equal(payload.environment, 'client')
    assert.deepEqual(
      payload.updates.map(({ path, acceptedPath }) => [path, acceptedPath]),
      [['/main.js', '/dep.js']],
    )
    assert.equal(dependency.lastHMRTimestamp, 0, 'old snapshots do not follow subsequent changes')
    const current = server.devtools.getSnapshot().find(({ name }) => name === 'client')
    assert.equal(
      current.modules.find(({ url }) => url === '/dep.js').lastHMRTimestamp,
      payload.updates[0].timestamp,
    )

    stop()
    const eventCount = events.length
    server.ws.send({ type: 'custom', event: 'fixture:event' })
    assert.equal(events.length, eventCount)
  },
)

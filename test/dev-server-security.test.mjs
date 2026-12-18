import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { parseSync } from 'rolldown/utils'
import { createServer } from '../dist/index.js'

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-dev-security-')))
  const root = path.join(dir, 'app')
  const outside = path.join(dir, 'outside')
  const pkg = path.join(root, 'node_modules/fixture')
  for (const folder of [outside, pkg, path.join(root, 'public')])
    fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true}')
  fs.writeFileSync(
    path.join(pkg, 'package.json'),
    '{"name":"fixture","type":"module","main":"index.js"}',
  )
  fs.writeFileSync(path.join(pkg, 'index.js'), 'export const value = 1')
  let server
  t.after(async () => {
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  async function start(config = {}) {
    server = await createServer({
      root,
      framework: 'vue',
      logLevel: 'silent',
      server: { host: '127.0.0.1' },
      ...config,
    })
    await server.listen(0)
    const base = `http://127.0.0.1:${server.config.server.port}`
    return { server, get: (url, options) => fetch(base + url, options) }
  }
  return { root, outside, pkg, start }
}

const fsUrl = (file) => '/@fs/' + file.replace(/\\/g, '/').replace(/^\//, '')

test('dev file checks cover query loaders, implicit extensions, package resolutions and static fallbacks', async (t) => {
  const { root, outside, start } = fixture(t)
  const privateFile = path.join(outside, 'private.txt')
  for (const file of ['private.txt', 'module.js', 'index.html', 'image.svg']) {
    fs.writeFileSync(path.join(outside, file), '/* PRIVATE_FIXTURE */')
  }
  fs.symlinkSync(outside, path.join(root, 'linked'), 'junction')
  fs.symlinkSync(outside, path.join(root, 'public/assets'), 'junction')
  fs.writeFileSync(path.join(root, 'public/ok.txt'), 'public asset')
  fs.writeFileSync(path.join(root, 'ok.txt'), 'local asset')
  fs.writeFileSync(path.join(root, 'public/file name.txt'), 'asset with spaces')
  fs.writeFileSync(path.join(root, '.env.local'), 'PRIVATE_FIXTURE=1')
  fs.mkdirSync(path.join(root, '.git'))
  fs.writeFileSync(path.join(root, '.git/config'), 'PRIVATE_FIXTURE')
  const loads = []
  const { server, get } = await start({
    plugins: [
      {
        name: 'fixture:paths',
        resolveId(id) {
          if (id === 'fixture-external') return path.join(outside, 'module.js')
        },
        load(id) {
          loads.push(id)
        },
      },
    ],
  })
  for (const url of [
    '/linked/module',
    '/linked/module.js',
    '/linked/private.txt?raw',
    fsUrl(privateFile) + '?raw',
    '/@modules/fixture-external',
    '/@modules/fixture?id=' + encodeURIComponent(path.join(outside, 'module.js')),
    '/@modules/fixture?id=' + encodeURIComponent(path.join(root, 'ok.txt')),
    '/.env.local',
    fsUrl(path.join(root, '.env.local')),
    '/.git/config',
  ]) {
    assert.equal(await server.transformRequest(url), null, url)
    assert.equal(server.moduleGraph.getModuleByUrl(url), undefined, url)
  }
  assert.equal(await server.transformRequest(privateFile + '?raw'), null)
  assert.equal(await server.transformRequest('/../outside/module.js'), null)
  assert.deepEqual(loads, [])
  for (const url of [
    '/linked/module.js',
    '/linked/private.txt?raw',
    '/linked/image.svg',
    '/assets/image.svg',
    '/assets/',
    '/%2eenv.local',
    '/.git/config',
    fsUrl(privateFile) + '?raw',
  ]) {
    const response = await get(url)
    assert.equal(response.status, 404, url)
    assert.doesNotMatch(await response.text(), /PRIVATE_FIXTURE/)
  }
  assert.equal((await get('/assets/image.svg', { method: 'HEAD' })).status, 404)
  assert.equal(await (await get('/ok.txt')).text(), 'public asset')
  assert.match(await (await get('/ok.txt?raw')).text(), /local asset/)
  const asset = await get('/file%20name.txt')
  assert.equal(await asset.text(), 'asset with spaces')
  assert.equal(
    (await get('/file%20name.txt', { headers: { 'If-None-Match': asset.headers.get('etag') } }))
      .status,
    304,
  )
})

test('client package transforms never evaluate ESM or CommonJS entries in the server', async (t) => {
  const { pkg, start } = fixture(t)
  const marker = '__nastiDevPackageLoaded'
  t.after(() => {
    delete globalThis[marker]
  })
  const mark = `globalThis.${marker} = true;`
  fs.writeFileSync(path.join(pkg, 'index.js'), `${mark} export const value = 1;`)
  fs.writeFileSync(path.join(pkg, 'other.js'), `${mark} export const value = 2;`)
  fs.writeFileSync(
    path.join(pkg, 'legacy.cjs'),
    `
    ${mark}
    Object.defineProperty(exports, '__esModule', { value: true })
    exports.default = 'client default'
    exports.label = 'client named'
  `,
  )
  const { get } = await start()
  const esm = await get('/@modules/fixture/other.js')
  assert.equal(esm.status, 200)
  assert.match(await esm.text(), /value = 2/)
  assert.equal(globalThis[marker], undefined)
  const cjs = await get('/@modules/fixture/legacy.cjs')
  assert.equal(cjs.status, 200)
  const code = await cjs.text()
  assert.equal(globalThis[marker], undefined)
  // Only the consumer should run this fixture, not the dependency optimizer.
  const client = await import('data:text/javascript,' + encodeURIComponent(code))
  assert.equal(client.label, 'client named')
  assert.equal(client.default, 'client default')
  assert.equal(globalThis[marker], true)
})

test('client imports keep statically provable shared bindings and CommonJS object exports', async (t) => {
  const { pkg, start } = fixture(t)
  fs.writeFileSync(path.join(pkg, 'shared.js'), 'export const context = {};')
  const reexport = 'export { context } from "./shared.js";'
  fs.writeFileSync(path.join(pkg, 'index.js'), reexport + ' export const other = 1;')
  fs.writeFileSync(path.join(pkg, 'sub.js'), reexport)
  fs.writeFileSync(
    path.join(pkg, 'object.cjs'),
    'module.exports = { value: 3, getLabel() { return "ok" } };',
  )
  const { server } = await start()
  const sub = await server.transformRequest('/@modules/fixture/sub.js')
  assert.match(sub.code, /from "\/@modules\/fixture"/)
  const object = await server.transformRequest('/@modules/fixture/object.cjs')
  const client = await import('data:text/javascript,' + encodeURIComponent(object.code))
  assert.equal(client.value, 3)
  assert.equal(client.getLabel(), 'ok')
})

test('virtual module IDs and HMR queries stay data and untrusted origins get no default CORS grant', async (t) => {
  const { root, start } = fixture(t)
  fs.writeFileSync(path.join(root, 'main.js'), 'export const value = 1')
  const target = path.join(root, "owner's.js")
  fs.writeFileSync(target, 'export const value = 2')
  const { get, server } = await start({
    resolve: { alias: { 'fixture-alias': target } },
    plugins: [
      {
        name: 'fixture:virtual',
        resolveId(id) {
          if (id.startsWith('virtual:')) {
            assert.equal(id, 'virtual:example')
            return '\0virtual:example'
          }
        },
        load(id) {
          if (id === '\0virtual:example') return "export { value } from 'fixture-alias'"
          if (id.startsWith(path.join(root, 'main.js') + '?')) return 'import.meta.hot.accept()'
        },
      },
    ],
  })
  const virtual = await server.transformRequest('/@modules/virtual:example')
  const parsed = parseSync('virtual.js', virtual.code)
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.module.staticExports[0].entries[0].moduleRequest.value, "/owner's.js")
  for (const invalid of ['virtual:bad`id', 'virtual:bad%0Aid', 'virtual:bad\\id']) {
    assert.equal(await server.transformRequest('/@modules/' + invalid), null)
  }
  const url = '/main.js?label=import.meta.env.MODE'
  const response = await get(url, { headers: { Origin: 'https://unrelated.example' } })
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  const code = await response.text()
  assert.deepEqual(parseSync('main.js', code).errors, [])
  assert.ok(code.includes(JSON.stringify(url)))
})

test('an import edge cannot authorize a package outside the allowed filesystem', async (t) => {
  const { root, pkg, outside, start } = fixture(t)
  const external = path.join(outside, 'module.js')
  fs.writeFileSync(external, 'export const value = "PRIVATE_FIXTURE"')
  fs.writeFileSync(path.join(pkg, 'index.js'), 'export { value } from "./linked/module.js"')
  fs.symlinkSync(outside, path.join(pkg, 'linked'), 'junction')
  const url = '/@modules/fixture/linked/module.js?id=' + encodeURIComponent(external)
  fs.writeFileSync(path.join(root, 'main.js'), `import ${JSON.stringify(url)}`)
  const { server } = await start()
  await assert.rejects(
    server.transformRequest('/@modules/fixture'),
    /outside the allowed filesystem paths/,
  )
  await server.transformRequest('/main.js')
  assert.equal(server.moduleGraph.getModuleByUrl(url).importers.size, 1)
  assert.equal(await server.transformRequest(url), null)
  assert.equal(await server.transformRequest(fsUrl(external)), null)
})

test('bundled dev only accepts module numbers issued by this engine, including tokenized pulls', async (t) => {
  const { root, outside, start } = fixture(t)
  fs.writeFileSync(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>')
  fs.writeFileSync(
    path.join(root, 'main.js'),
    `
    globalThis.load = () => import("./lazy.js")
    globalThis.denied = () => import("./denied.js")
  `,
  )
  fs.writeFileSync(path.join(root, 'lazy.js'), 'export const value = "LAZY_FIXTURE"')
  fs.writeFileSync(path.join(root, 'denied.js'), 'export * from "../outside/private.js"')
  fs.writeFileSync(path.join(outside, 'private.js'), 'export const value = "PRIVATE_FIXTURE"')
  fs.writeFileSync(path.join(root, 'other.js'), 'export const value = "NOT_LAZY"')
  const { get } = await start({ experimental: { bundledDev: true } })
  const code = await (await get('/assets/main.js')).text()
  // Run the emitted client without its ESM export list. Let the real runtime
  // encode the session, module set and nonce rather than hardcoding a bitset.
  const context = { URL, crypto, btoa, WebSocket: class {} }
  runInNewContext(code.replace(/^export \{.*$/gm, ''), context)
  const runtime = context.__rolldown_runtime__
  assert.equal(runtime.nums.has('other.js'), false)
  const query = runtime.encodeHave(new Set(), new Set(['lazy.js']), 42)
  const patch = '/__rolldown_hmr_patch.js?'
  const have = '/__rolldown_hmr_have'
  const headers = { 'Content-Type': 'application/x-rolldown-hmr-have' }
  const post = (body) => get(have, { method: 'POST', headers, body })
  const token = await (await post(query)).text()
  for (const params of [query, `t=${token}&n=42`]) {
    const response = await get(patch + params)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.text()
    assert.match(body, /beginPayload\(\d+, 42\)/)
    assert.match(body, /LAZY_FIXTURE/)
    assert.match(body, /sourceMappingURL=data:application\/json;base64,/)
    assert.doesNotMatch(body, /NOT_LAZY/)
  }

  for (const params of [
    `t=${token}&n=42`,
    'id=other.js',
    `s=${runtime.epoch}&l=invalid`,
    's=wrong',
  ]) {
    const response = await get(patch + params)
    assert.equal(response.status, 200)
    const body = await response.text()
    assert.match(body, /__rolldown_runtime__\.reloadNeeded\(/)
    assert.doesNotMatch(body, /NOT_LAZY|LAZY_FIXTURE/)
  }
  assert.equal((await get(have)).status, 405)
  assert.equal((await get(have, { method: 'POST', body: query })).status, 415)
  assert.equal((await post('x'.repeat(300 * 1024))).status, 413)
  for (const route of ['/@nasti/lazy', '/@vite/lazy']) {
    const denied = await get(`${route}?id=other.js&clientId=fixture`)
    assert.equal(denied.status, 404)
    assert.doesNotMatch(await denied.text(), /NOT_LAZY/)
  }
  const denied = await get(patch + runtime.encodeHave(new Set(), new Set(['denied.js'])))
  assert.equal(denied.status, 500)
  assert.doesNotMatch(await denied.text(), /PRIVATE_FIXTURE/)
})

test(
  'bundled dev pulls lazy modules and reloads fresh output on the bound port',
  {
    skip: process.env.NASTI_BROWSER_TESTS !== '1',
    timeout: 30000,
  },
  async (t) => {
    const { root, start } = fixture(t)
    fs.writeFileSync(
      path.join(root, 'index.html'),
      '<script type="module" src="/main.js"></script>',
    )
    const data = path.join(root, 'data.json')
    fs.writeFileSync(data, '{"title":"before"}')
    fs.writeFileSync(
      path.join(root, 'main.js'),
      'import data from "./data.json"; document.title = data.title; globalThis.load = () => import("./lazy.js")',
    )
    fs.writeFileSync(path.join(root, 'lazy.js'), 'export const value = 42')
    const { server } = await start({ experimental: { bundledDev: true } })
    const require = createRequire(
      new URL('../playground/tanstack-react/package.json', import.meta.url),
    )
    const browser = await require('playwright').chromium.launch({
      executablePath: process.env.NASTI_CHROME_PATH || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const socket = page.waitForEvent('websocket')
    await page.goto(`http://127.0.0.1:${server.config.server.port}`)
    assert.equal(new URL((await socket).url()).port, String(server.config.server.port))
    assert.equal(await page.title(), 'before')
    assert.equal(await page.evaluate(async () => (await window.load()).value), 42)
    const update = (await socket).waitForEvent('framereceived', {
      predicate: ({ payload }) => JSON.parse(payload).type === 'hmr:update',
    })
    fs.writeFileSync(data, '{"title":"after"}')
    const message = JSON.parse((await update).payload)
    assert.ok(
      message.gen > 0 &&
        message.changedIds.includes('data.json') &&
        message.staleIds.includes('data.json'),
    )
    await page.waitForFunction(() => document.title === 'after')
    assert.equal(await page.evaluate(async () => (await window.load()).value), 42)
  },
)

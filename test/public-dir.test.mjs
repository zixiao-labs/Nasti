import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { build, createServer } from '../dist/index.js'

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-public-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'app')
  const files = path.join(root, 'public')
  fs.mkdirSync(path.join(files, 'icons'), { recursive: true })
  fs.writeFileSync(path.join(files, 'icons/app icon.png'), Buffer.from([0, 255, 1]))
  fs.writeFileSync(path.join(files, 'robots.txt'), 'User-agent: *')
  fs.writeFileSync(path.join(files, 'vendor.js'), 'window.vendor = true;')
  fs.writeFileSync(path.join(files, 'help.html'), '<p>Static page</p>')
  fs.writeFileSync(path.join(root, 'main.js'), 'console.log(window.vendor)')
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<html><head><link rel="icon" href="/icons/app%20icon.png?v=1#app"></head>
     <body><a href="/help.html">Help</a><a href="/route">Route</a>
     <script src="/vendor.js?v=2"></script><script type="module" src="/main.js"></script></body></html>`,
  )
  return { root, files, config: { root, framework: 'vue', logLevel: 'silent' } }
}

for (const bundledDev of [false, true]) {
  test(`public scripts and HTML are served verbatim (bundledDev: ${bundledDev})`, async (t) => {
    const { config } = fixture(t)
    const server = await createServer({
      ...config,
      experimental: { bundledDev },
      server: { host: '127.0.0.1' },
    })
    t.after(() => server.close())
    await server.listen(0)
    const get = async (url) => {
      const response = await fetch(`http://127.0.0.1:${server.config.server.port}${url}`)
      assert.equal(response.status, 200)
      return response.text()
    }
    assert.match(await get('/'), /src="\/vendor\.js\?v=2"/)
    assert.equal(await get('/vendor.js?v=2'), 'window.vendor = true;')
    assert.equal(await get('/help.html'), '<p>Static page</p>')
    assert.equal(await get('/robots.txt'), 'User-agent: *')
  })
}

test('build copies public files into the client output without hashing or bundling', async (t) => {
  const { root, files, config } = fixture(t)
  const outDir = path.join(root, 'site')
  fs.writeFileSync(path.join(files, 'index.html'), 'must not replace the app')
  fs.writeFileSync(path.join(root, 'server.js'), 'export default 42')
  const options = {
    ...config,
    base: '/app/',
    build: { outDir: 'site', emptyOutDir: false },
    environments: { ssr: { entry: 'server.js' } },
  }
  await build(options)
  const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
  assert.match(html, /href="\/app\/icons\/app%20icon\.png\?v=1#app"/)
  assert.match(html, /href="\/app\/help\.html"/)
  assert.match(html, /href="\/route"/)
  assert.match(html, /src="\/app\/vendor\.js\?v=2"/)
  assert.match(html, /src="\/app\/assets\/main\.[^"]+\.js"/)
  assert.equal(fs.readFileSync(path.join(outDir, 'vendor.js'), 'utf8'), 'window.vendor = true;')
  assert.deepEqual(
    fs.readFileSync(path.join(outDir, 'icons/app icon.png')),
    Buffer.from([0, 255, 1]),
  )
  assert.equal(fs.existsSync(path.join(outDir, 'public')), false)
  assert.equal(fs.existsSync(path.join(outDir, 'ssr/robots.txt')), false)
  fs.writeFileSync(path.join(files, 'robots.txt'), 'updated')
  fs.writeFileSync(path.join(outDir, 'keep.txt'), 'keep')
  await build(options)
  assert.equal(fs.readFileSync(path.join(outDir, 'robots.txt'), 'utf8'), 'updated')
  assert.equal(fs.readFileSync(path.join(outDir, 'keep.txt'), 'utf8'), 'keep')
})

test('public copy skips sensitive files and links and refuses unsafe destinations', async (t) => {
  const { root, files, config } = fixture(t)
  const outside = path.join(root, '../outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'private.txt'), 'private')
  fs.symlinkSync(outside, path.join(files, 'linked'), 'junction')
  fs.writeFileSync(path.join(files, '.env.local'), 'secret')
  fs.writeFileSync(path.join(files, 'icons/private.key'), 'secret')
  await build(config)
  for (const name of ['linked', '.env.local', 'icons/private.key']) {
    assert.equal(fs.existsSync(path.join(root, 'dist', name)), false, name)
  }
  await assert.rejects(build({ ...config, build: { outDir: 'public' } }), /overlap public/)
  await assert.rejects(build({ ...config, build: { outDir: 'public/out' } }), /overlap public/)
  assert.equal(fs.readFileSync(path.join(files, 'robots.txt'), 'utf8'), 'User-agent: *')
  fs.symlinkSync(outside, path.join(root, 'dist/escape'), 'junction')
  fs.mkdirSync(path.join(files, 'escape'))
  fs.writeFileSync(path.join(files, 'escape/private.txt'), 'overwrite')
  await assert.rejects(build({ ...config, build: { emptyOutDir: false } }), /symlink/)
  assert.equal(fs.readFileSync(path.join(outside, 'private.txt'), 'utf8'), 'private')
})

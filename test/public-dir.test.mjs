import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { build, createServer, createTanStackStartPreview } from '../dist/index.js'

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

function assertPreviewRejected(root, message, outDir = 'dist') {
  const cli = fileURLToPath(new URL('../bin/nasti.js', import.meta.url))
  const args = [cli, 'preview', root, '--outDir', outDir, '--port', '0']
  const result = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.status, 1, result.error?.message)
  assert.match(result.stderr, message)
}

for (const bundledDev of [false, true]) {
  test(`public scripts and HTML are served verbatim (bundledDev: ${bundledDev})`, async (t) => {
    const { config, files } = fixture(t)
    fs.writeFileSync(path.join(files, 'index.html'), 'not the app')
    fs.writeFileSync(path.join(files, '%69ndex.html'), 'literal percent')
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
    const app = await get('/')
    assert.match(app, /src="\/vendor\.js\?v=2"/)
    assert.equal(await get('/index.html'), app)
    assert.equal(await get('/%69ndex.html?view=app'), app)
    assert.equal(await get('/index%2Ehtml'), app)
    assert.equal(await get('/%2569ndex.html'), 'literal percent')
    assert.equal(await get('/vendor.js?v=2'), 'window.vendor = true;')
    assert.equal(await get('/help.html'), '<p>Static page</p>')
    assert.equal(await get('/%68elp.html'), '<p>Static page</p>')
    assert.equal(await get('/robots.txt'), 'User-agent: *')
  })
}

test('a public script rebased onto a source entry URL keeps its own identity', async (t) => {
  const { root, config } = fixture(t)
  fs.mkdirSync(path.join(root, 'app'))
  fs.writeFileSync(path.join(root, 'app/vendor.js'), 'console.log("app entry")')
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<script src="/vendor.js"></script><script type="module" src="/app/vendor.js"></script>',
  )
  const { output } = await build({ ...config, base: '/app/' })
  const entries = output.filter((chunk) => chunk.isEntry)
  assert.equal(entries.length, 1)
  assert.equal(
    fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8'),
    `<script src="/app/vendor.js"></script><script type="module" src="/app/${entries[0].fileName}"></script>`,
  )
})

test('only real HTML attributes are rewritten, including unquoted URLs', async (t) => {
  const { root, files, config } = fixture(t)
  fs.writeFileSync(path.join(files, 'logo.png'), 'logo')
  const text = `<textarea><img src="/logo.png"></textarea>
    <script>const example = '<img src="/logo.png"><script src="/missing.js">'</script>
    <!-- <a href="/help.html"><script src="/missing.js"></script> -->
    <style>body::before { content: '<img src="/logo.png">' }</style>`
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `${text}
    <img src=/logo.png><a href=/help.html>Help</a><video poster=/logo.png></video>
    <script src=/vendor.js></script><script type=module src=/main.js></script>`,
  )
  const { output } = await build({ ...config, base: '/app/' })
  const entry = output.find((chunk) => chunk.isEntry)
  assert.equal(
    fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8'),
    `${text}
    <img src=/app/logo.png><a href=/app/help.html>Help</a><video poster=/app/logo.png></video>
    <script src=/app/vendor.js></script><script type=module src=/app/${entry.fileName}></script>`,
  )
})

test('noscript rebases fallback assets without adding script entries or rewriting text', async (t) => {
  const { root, files, config } = fixture(t)
  fs.writeFileSync(path.join(files, 'fallback.css'), 'body { color: navy }')
  const text = `<style>body::before { content: '<a href="/help.html">' }</style>
    <textarea><a href="/help.html"></textarea>
    <script>const example = '<a href="/help.html">'</script>
    <script src="/missing.js"></script><script src="/main.js"></script>`
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<head><noscript>\r\n<link rel="stylesheet" href="/fallback.css"></noscript></head>
     <body><noscript><a href="/help.html">Help</a>${text}</noscript>
     <script src="/main.js"></script></body>`,
  )
  const { output } = await build({ ...config, base: '/app/' })
  assert.equal(output.filter((item) => item.isEntry).length, 1)
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(
    html.includes('<noscript>\r\n<link rel="stylesheet" href="/app/fallback.css"></noscript>'),
  )
  assert.ok(html.includes(`<noscript><a href="/app/help.html">Help</a>${text}</noscript>`))
})

test('an unclosed comment in noscript cannot hide the following entry script', async (t) => {
  const { root, config } = fixture(t)
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<noscript><!--</noscript><script src="/main.js"></script>',
  )
  const { output } = await build({ ...config, base: '/sub/' })
  const entry = output.find((item) => item.isEntry)
  assert.equal(
    fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8'),
    `<noscript><!--</noscript><script src="/sub/${entry.fileName}"></script>`,
  )
})

test('HTML URLs use decoded attributes for lookup and escape rewritten values', async (t) => {
  const { root, files, config } = fixture(t)
  fs.writeFileSync(path.join(files, 'a&b.png'), 'logo')
  fs.writeFileSync(path.join(files, 'a&b.js'), 'window.vendor = true')
  const untouched = '<a href="/missing&#38;file" data-src="/a&amp;b.png">Help</a>'
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `${untouched}
     <img src="/a&amp;b.png?q=&quot;x&quot;&amp;v=1" srcset='/a&#38;b.png?q=&#39;x&#39; 2x'>
     <img src=/a&amp;b.png#one&#32;two>
     <script src="/a&amp;b.js"></script><script src="/m&#97;in.js"></script>`,
  )
  const { output } = await build({ ...config, base: '/app/' })
  const entries = output.filter((item) => item.isEntry)
  assert.equal(entries.length, 1)
  assert.equal(
    fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8'),
    `${untouched}
     <img src="/app/a&amp;b.png?q=&quot;x&quot;&amp;v=1" srcset='/app/a&amp;b.png?q=&#39;x&#39; 2x'>
     <img src=/app/a&amp;b.png#one&#32;two>
     <script src="/app/a&amp;b.js"></script><script src="/app/${entries[0].fileName}"></script>`,
  )
})

test('nested HTML resolves scripts relative to the HTML before checking public files', async (t) => {
  const { root, files, config } = fixture(t)
  fs.mkdirSync(path.join(root, 'pages'))
  fs.writeFileSync(path.join(root, 'pages/vendor.js'), 'console.log("page entry")')
  fs.writeFileSync(path.join(files, 'shared.js'), 'window.shared = true')
  fs.writeFileSync(
    path.join(root, 'pages/app.html'),
    '<script src="/vendor.js?v=1"></script><script src="../shared.js"></script>' +
      '<script type="module" src="./vendor.js?v=2"></script>',
  )
  const { output } = await build({
    ...config,
    environments: { client: { html: 'pages/app.html' } },
  })
  const entries = output.filter((item) => item.isEntry)
  assert.equal(entries.length, 1)
  assert.match(entries[0].code, /page entry/)
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(html.includes(`src="/${entries[0].fileName}"`))
  assert.ok(html.includes('src="/vendor.js?v=1"'))
  assert.ok(html.includes('src="/shared.js"'))
})

test('entry discovery and replacement use the actual script src, not quoted text', async (t) => {
  const { root, config } = fixture(t)
  const attrs = `data-note=' src="/missing.js" >' data-src="/main.js"`
  fs.writeFileSync(path.join(root, 'index.html'), `<script ${attrs} SrC = "/main.js?v=1"></script>`)
  const { output } = await build({ ...config, base: '/app/' })
  const entry = output.find((item) => item.isEntry)
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(html.includes(`<script ${attrs} SrC = "/app/${entry.fileName}">`))
})

test('all script src attributes match case-insensitively but their paths do not', async (t) => {
  const { root, config } = fixture(t)
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<script SRC='/main.js'></script><script sRc="./main.js#app"></script><script src="/MAIN.js"></script>`,
  )
  const { output } = await build({ ...config, environments: { client: { entry: 'main.js' } } })
  const entry = output.find((item) => item.isEntry)
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(html.includes(`SRC='/${entry.fileName}'`))
  assert.ok(html.includes(`sRc="/${entry.fileName}"`))
  assert.ok(html.includes('src="/MAIN.js"'))
})

test('nested public scripts follow the emitted index.html and keep their URL suffix', async (t) => {
  const { root, files, config } = fixture(t)
  fs.mkdirSync(path.join(root, 'pages'))
  fs.mkdirSync(path.join(files, 'pages'))
  fs.writeFileSync(path.join(root, 'pages/widget.js'), 'throw new Error("not an entry")')
  fs.writeFileSync(path.join(files, 'pages/widget.js'), 'window.widget = true')
  fs.writeFileSync(
    path.join(root, 'pages/app.html'),
    '<script src="./widget.js?v=3#part"></script><script src="/main.js"></script>',
  )
  const { output } = await build({
    ...config,
    base: '/app/',
    environments: { client: { html: 'pages/app.html' } },
  })
  assert.equal(output.filter((item) => item.isEntry).length, 1)
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(html.includes('src="/app/pages/widget.js?v=3#part"'))
  assert.equal(
    fs.readFileSync(path.join(root, 'dist/pages/widget.js'), 'utf8'),
    'window.widget = true',
  )
})

test('img and source srcsets rebase only public URLs, not descriptors or inline data', async (t) => {
  const { root, files, config } = fixture(t)
  fs.writeFileSync(path.join(files, 'logo.png'), 'logo')
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<picture><source srcset='/logo.png?v=1,2#small 480w,
       //cdn.test/logo.png 960w, /missing.png 1200w'>
     <img src="/logo.png" srcset="data:image/png;base64,/logo.png 1x, /logo.png 2x, /icons/app%20icon.png 3x">
     <source srcset=/logo.png><img alt="Example: srcset=/logo.png" srcset = /logo.png>
     <img srcset="/logo.png, /logo.png 2x"></picture><script src="/main.js"></script>`,
  )
  await build({ ...config, base: '/app/' })
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  assert.ok(
    html.includes(`srcset='/app/logo.png?v=1,2#small 480w,
       //cdn.test/logo.png 960w, /missing.png 1200w'`),
  )
  assert.ok(
    html.includes(
      'src="/app/logo.png" srcset="data:image/png;base64,/logo.png 1x, /app/logo.png 2x, /app/icons/app%20icon.png 3x"',
    ),
  )
  assert.ok(html.includes('<source srcset=/app/logo.png>'))
  assert.ok(html.includes('<img alt="Example: srcset=/logo.png" srcset = /app/logo.png>'))
  assert.ok(html.includes('srcset="/app/logo.png, /app/logo.png 2x"'))
})

test('public files cannot select Start preview or provide its server entry', async (t) => {
  const { root, files, config } = fixture(t)
  for (const name of ['client', 'server']) {
    fs.mkdirSync(path.join(files, name))
    fs.writeFileSync(path.join(files, name, 'nasti-start.json'), '{"version":1,"base":"/"}')
  }
  fs.writeFileSync(path.join(files, 'server/server.mjs'), 'export default {}')
  fs.writeFileSync(path.join(files, 'server/guide.txt'), 'static')
  await build(config)
  const outDir = path.join(root, 'dist')
  assert.equal(fs.readFileSync(path.join(outDir, 'server/guide.txt'), 'utf8'), 'static')
  assert.equal(fs.existsSync(path.join(outDir, 'client/nasti-start.json')), false)
  assert.equal(fs.existsSync(path.join(outDir, 'server/nasti-start.json')), false)
  assert.equal(fs.existsSync(path.join(outDir, 'server/server.mjs')), false)
  await assert.rejects(createTanStackStartPreview(outDir), { code: 'ENOENT' })

  fs.writeFileSync(path.join(outDir, 'server/nasti-start.json'), '{"version":1,"base":"/"}')
  await assert.rejects(build({ ...config, build: { emptyOutDir: false } }), /reuse Start output/)
  assertPreviewRejected(root, /Use the Start output root/, 'dist/server')
})

test('preview refuses legacy Start output even if only the client marker and a server map remain', async (t) => {
  const { root, config } = fixture(t)
  fs.mkdirSync(path.join(root, 'dist/client'), { recursive: true })
  fs.mkdirSync(path.join(root, 'dist/server'))
  fs.writeFileSync(path.join(root, 'dist/client/nasti-start.json'), '{"version":1,"base":"/"}')
  fs.writeFileSync(path.join(root, 'dist/server/server.mjs.map'), 'server source')
  assertPreviewRejected(root, /Rebuild.*Start output/)
  await assert.rejects(build({ ...config, build: { emptyOutDir: false } }), /Rebuild.*Start output/)
  fs.unlinkSync(path.join(root, 'dist/client/nasti-start.json'))
  fs.writeFileSync(path.join(root, 'dist/server/server.mjs'), 'throw new Error("must not run")')
  assertPreviewRejected(root, /Rebuild.*Start output/)
})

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

test('retained output removes only unchanged public copies, even after public/ is removed', async (t) => {
  const { root, files, config } = fixture(t)
  const options = { ...config, build: { emptyOutDir: false } }
  const outDir = path.join(root, 'dist')
  fs.writeFileSync(path.join(root, 'index.html'), '<script src="/main.js"></script>')
  await build(options)
  fs.unlinkSync(path.join(files, 'help.html'))
  fs.writeFileSync(path.join(outDir, 'keep.txt'), 'keep')
  await build(options)
  assert.equal(fs.existsSync(path.join(outDir, 'help.html')), false)
  fs.writeFileSync(path.join(outDir, 'robots.txt'), 'managed elsewhere')
  fs.rmSync(files, { recursive: true })
  await build(options)
  assert.equal(fs.existsSync(path.join(outDir, 'icons/app icon.png')), false)
  assert.equal(fs.readFileSync(path.join(outDir, 'robots.txt'), 'utf8'), 'managed elsewhere')
  assert.equal(fs.readFileSync(path.join(outDir, 'keep.txt'), 'utf8'), 'keep')
})

test('retained output prunes only empty parents when a public directory becomes a file', async (t) => {
  const { root, files, config } = fixture(t)
  const options = { ...config, build: { emptyOutDir: false } }
  const asset = path.join(files, 'asset')
  fs.mkdirSync(path.join(asset, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(asset, 'nested/file.txt'), 'old')
  await build(options)

  const keep = path.join(root, 'dist/icons/keep.txt')
  fs.writeFileSync(keep, 'unrelated')
  fs.rmSync(path.join(files, 'icons'), { recursive: true })
  fs.rmSync(asset, { recursive: true })
  fs.writeFileSync(asset, 'new')
  await build(options)
  assert.equal(fs.readFileSync(path.join(root, 'dist/asset'), 'utf8'), 'new')
  assert.equal(fs.readFileSync(keep, 'utf8'), 'unrelated')
  assert.equal(fs.existsSync(path.join(root, 'dist/icons/app icon.png')), false)
})

test('a symlinked public root fails before dev startup or build output cleanup', async (t) => {
  const { root, files, config } = fixture(t)
  const shared = path.join(root, '../shared')
  fs.renameSync(files, shared)
  fs.symlinkSync(shared, files, 'junction')
  fs.writeFileSync(path.join(root, 'index.html'), '<script src="/main.js"></script>')
  fs.mkdirSync(path.join(root, 'dist'))
  const retained = path.join(root, 'dist/keep.txt')
  fs.writeFileSync(retained, 'keep')
  await assert.rejects(build(config), /public\/.*symlink/)
  assert.equal(fs.readFileSync(retained, 'utf8'), 'keep')
  await assert.rejects(createServer(config), /public\/.*symlink/)
})

test('public cleanup does not follow a replaced output directory', async (t) => {
  const { root, files, config } = fixture(t)
  const icons = path.join(root, 'dist/icons')
  const outside = path.join(root, '../saved-icons')
  await build(config)
  fs.renameSync(icons, outside)
  fs.symlinkSync(outside, icons, 'junction')
  fs.rmSync(path.join(files, 'icons'), { recursive: true })
  await build({ ...config, build: { emptyOutDir: false } })
  assert.ok(fs.existsSync(path.join(outside, 'app icon.png')))
})

test('public copy rejects a directory swapped for a link after enumeration', async (t) => {
  const { root, files, config } = fixture(t)
  const icons = path.join(files, 'icons')
  const outside = path.join(root, '../saved-icons')
  const readdir = fs.readdirSync
  t.mock.method(fs, 'readdirSync', (dir, options) => {
    const entries = readdir(dir, options)
    if (dir === files && options?.withFileTypes) {
      fs.renameSync(icons, outside)
      fs.symlinkSync(outside, icons, 'junction')
    }
    return entries
  })
  await assert.rejects(build(config), /public\/ source changed/)
  assert.equal(fs.existsSync(path.join(root, 'dist/icons/app icon.png')), false)
})

test('a failed retained copy tracks completed files and keeps earlier ownership', async (t) => {
  const { root, files, config } = fixture(t)
  const options = { ...config, build: { emptyOutDir: false } }
  const outDir = path.join(root, 'dist')
  fs.writeFileSync(path.join(root, 'index.html'), '<script src="/main.js"></script>')
  await build(options)
  fs.writeFileSync(path.join(files, 'new.txt'), 'new')
  const copy = fs.copyFileSync
  const copied = []
  let unrelated
  const failure = t.mock.method(fs, 'copyFileSync', (source, target, ...args) => {
    if (copied.length === 2) {
      unrelated = path.relative(files, source)
      fs.writeFileSync(path.join(outDir, unrelated), 'managed elsewhere')
      throw new Error('copy interrupted')
    }
    copy(source, target, ...args)
    copied.push(path.relative(files, source))
  })
  await assert.rejects(build(options), /copy interrupted/)
  failure.mock.restore()
  for (const name of copied) assert.ok(fs.existsSync(path.join(outDir, name)))
  fs.writeFileSync(path.join(outDir, 'keep.txt'), 'keep')
  fs.rmSync(files, { recursive: true })
  await build(options)
  for (const name of ['help.html', 'icons/app icon.png', 'robots.txt', 'vendor.js', 'new.txt']) {
    if (name === unrelated) continue
    assert.equal(fs.existsSync(path.join(outDir, name)), false, name)
  }
  assert.equal(fs.readFileSync(path.join(outDir, unrelated), 'utf8'), 'managed elsewhere')
  assert.equal(fs.readFileSync(path.join(outDir, 'keep.txt'), 'utf8'), 'keep')
})

test('a failed manifest commit blocks retained builds and preview until a clean rebuild', async (t) => {
  const { root, config } = fixture(t)
  const options = { ...config, build: { emptyOutDir: false } }
  await build(options)
  const manifest = path.join(root, 'dist/.nasti-public.json')
  const previous = fs.readFileSync(manifest, 'utf8')
  const rename = fs.renameSync
  const failure = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === manifest) throw new Error('manifest commit failed')
    rename(from, to)
  })
  await assert.rejects(build(options), /manifest commit failed/)
  failure.mock.restore()
  assert.equal(fs.readFileSync(manifest, 'utf8'), previous)
  await assert.rejects(build(options), /Unfinished public copy/)
  assertPreviewRejected(root, /Unfinished public copy/)
  await build(config)
  assert.equal(fs.existsSync(path.join(root, 'dist/.nasti-public.tmp')), false)
})

test('output overlap is checked by path segment before cleaning any files', async (t) => {
  const { root, files, config } = fixture(t)
  const cache = path.join(files, '..cache')
  fs.mkdirSync(cache)
  fs.writeFileSync(path.join(cache, 'keep.txt'), 'keep')
  fs.symlinkSync(files, path.join(root, 'alias'), 'junction')
  for (const outDir of ['public/..cache', 'alias/..cache', 'alias/not-created']) {
    await assert.rejects(build({ ...config, build: { outDir } }), /overlap public/)
    assert.equal(fs.readFileSync(path.join(cache, 'keep.txt'), 'utf8'), 'keep')
  }
  assert.equal(fs.existsSync(path.join(files, 'not-created')), false)
  await build({ ...config, build: { outDir: 'public-out' } })
  assert.equal(fs.readFileSync(path.join(root, 'public-out/..cache/keep.txt'), 'utf8'), 'keep')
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

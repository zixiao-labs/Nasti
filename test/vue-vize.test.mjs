import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseSync } from 'oxc-parser'
import { SourceMapGenerator } from 'source-map-js'
import { build, createServer } from '../dist/index.js'

const require = createRequire(import.meta.url)
const [major, minor] = process.versions.node.split('.').map(Number)
const vizeSupported = major > 22 || (major === 22 && minor >= 12)
const vize = { compiler: 'vize' }
const appSource = `
<script setup lang="ts">
import { ref as 引用 } from 'vue'
const count = 引用<number>(0)
const color: string = 'red'
</script>
<template><button @click="count++">计数: {{ count }}</button></template>
<style scoped>button { color: v-bind(color) }</style>
<style>button { padding: 2px }</style>
`
const styleQuery = '/App.vue?vue&type=style&index=0&lang.css'

function fixture(t, withVize = vizeSupported) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-vize-')))
  const servers = []
  t.after(async () => {
    for (const server of servers) await server.close()
    fs.rmSync(root, { force: true, recursive: true })
  })
  for (const dependency of withVize ? ['vue', '@vizejs/native'] : ['vue']) {
    const target = path.dirname(require.resolve(`${dependency}/package.json`))
    const link = path.join(root, 'node_modules', dependency)
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(target, link, 'junction')
  }
  const write = (file, contents) => fs.writeFileSync(path.join(root, file), contents)
  write('package.json', JSON.stringify({ private: true, type: 'module', dependencies: { vue: '*' } }))
  write('index.html', '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>')
  write('main.js', `import { createApp } from 'vue'; import App from './App.vue'; createApp(App).mount('#app')`)
  write('App.vue', appSource)
  const config = {
    root,
    framework: 'vue',
    logLevel: 'silent',
    environments: { client: { vue: vize } },
    server: { host: '127.0.0.1', port: 0 },
  }
  return {
    config,
    write,
    async serve(overrides) {
      const server = await createServer({ ...config, ...overrides })
      servers.push(server)
      return server
    },
  }
}

test('Vize beta is explicit and reports a missing native package or unsupported Node', async (t) => {
  const f = fixture(t, false)
  const normal = await f.serve({ environments: {} })
  assert.match((await normal.transformRequest('/App.vue')).code, /__VUE_HMR_RUNTIME__\.rerender/)

  const enabled = await f.serve()
  await assert.rejects(enabled.transformRequest('/App.vue'), vizeSupported
    ? /Unable to load @vizejs\/native.*npm install/
    : /Vize beta requires Node\.js 22\.12/)
})

test('Vize compiles TS, binds the default export, chains maps and serves cold scoped CSS per environment', {
  skip: !vizeSupported,
}, async (t) => {
  const f = fixture(t)
  const server = await f.serve({
    environments: {
      client: { vue: {
        ...vize,
        transformSfc(source, { filename }) {
          const map = new SourceMapGenerator({ file: filename })
          for (const [index, line] of source.split('\n').entries()) {
            for (let column = 0; column < line.length; column++) {
              map.addMapping({
                generated: { line: index + 2, column },
                original: { line: index + 1, column },
                source: 'original.vue',
              })
            }
          }
          return { code: '\n' + source, map: map.toJSON() }
        },
      } },
      other: { consumer: 'client' },
    },
  })
  const style = await server.transformRequest(styleQuery)
  const { code, map } = await server.transformRequest('/App.vue')
  assert.deepEqual(parseSync('App.js', code).errors, [])
  assert.match(code, /__VUE_HMR_RUNTIME__\.reload/)
  assert.ok(map.sources.some((source) => source.endsWith('original.vue')))
  const scopeId = code.match(/__scopeId = "(data-v-\w+)"/)?.[1]
  assert.ok(scopeId)
  assert.ok(style.code.includes(`button[${scopeId}]`))
  assert.ok(style.code.includes(`var(--${scopeId.slice(7)}-color)`))
  assert.match((await server.transformEnvironmentRequest('other', '/App.vue')).code, /__VUE_HMR_RUNTIME__\.rerender/)
})

test('Vize HMR keeps the newer style cache when an older SFC transform finishes last', {
  skip: !vizeSupported,
  timeout: 5000,
}, async (t) => {
  const f = fixture(t)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const updated = Promise.withResolvers()
  const file = path.join(f.config.root, 'App.vue')
  const server = await f.serve({
    environments: { client: { vue: {
      ...vize,
      async transformSfc(source) {
        if (source.includes('color: red')) {
          started.resolve()
          await release.promise
        }
        return source
      },
    } } },
    plugins: [{
      name: 'fixture:vize-hmr',
      handleHotUpdateApp({ file: updatedFile }) {
        if (updatedFile === file) updated.resolve()
      },
    }],
  })
  await server.watcher.unwatch(f.config.root)
  const component = (color) => `<template><p>Styled</p></template><style scoped>p { color: ${color} }</style>`
  f.write('App.vue', component('red'))
  const older = server.transformRequest('/App.vue')
  t.after(() => release.resolve())
  await started.promise
  f.write('App.vue', component('blue'))
  server.watcher.emit('change', file)
  await updated.promise
  release.resolve()
  await older
  assert.match((await server.transformRequest(styleQuery)).code, /color:\s*blue/)
})

test('Vize style loads enforce the dev realpath allowlist even on a cache hit, but builds allow external components', {
  skip: !vizeSupported,
}, async (t) => {
  const f = fixture(t)
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-vize-external-')))
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }))
  const external = path.join(outside, 'external')
  const local = path.join(f.config.root, 'local')
  const linked = path.join(f.config.root, 'linked')
  const query = '/linked' + styleQuery
  fs.mkdirSync(local)
  fs.mkdirSync(external)
  f.write('local/App.vue', '<template><p>Local</p></template><style>p { color: red }</style>')
  fs.writeFileSync(path.join(external, 'App.vue'), '<template><p>External</p></template><style>p { color: #123456 }</style>')
  const server = await f.serve()
  await server.watcher.unwatch(f.config.root)

  fs.symlinkSync(external, linked, 'junction')
  await assert.rejects(server.transformRequest(query), /outside the allowed filesystem paths/)

  fs.rmSync(linked, { recursive: true })
  fs.symlinkSync(local, linked, 'junction')
  assert.ok((await server.transformRequest('/linked/App.vue'))?.code)
  fs.rmSync(linked, { recursive: true })
  fs.symlinkSync(external, linked, 'junction')
  await assert.rejects(server.transformRequest(query), /outside the allowed filesystem paths/)

  f.write('main.js', `import { createApp } from 'vue'; import App from './linked/App.vue'; createApp(App).mount('#app')`)
  const { output } = await build(f.config)
  assert.match(String(output.find((file) => file.fileName.endsWith('.css'))?.source), /#123456/)

  const symlinkedRoot = path.join(outside, 'app-root')
  fs.symlinkSync(f.config.root, symlinkedRoot, 'junction')
  const aliased = await f.serve({ root: symlinkedRoot })
  assert.match((await aliased.transformRequest(styleQuery)).code, /data-v-/)
  await assert.rejects(aliased.transformRequest(query), /outside the allowed filesystem paths/)
})

test('Vize production bundles template-only and Options API SFCs and extracts scoped CSS', {
  skip: !vizeSupported,
}, async (t) => {
  const f = fixture(t)
  f.write('Only.vue', '<template><h2 class="only">template-only</h2></template><style scoped>.only{color:blue}</style>')
  f.write('Options.vue', `
    <script>export default { data() { return { message: 'options-api' } } }</script>
    <template><h3>{{ message }}</h3></template>
  `)
  f.write('main.js', `
    import { createApp, h } from 'vue'
    import App from './App.vue'
    import Only from './Only.vue'
    import Options from './Options.vue'
    createApp({render: () => [h(App), h(Only), h(Options)]}).mount('#app')
  `)
  const { output } = await build({ ...f.config, build: { sourcemap: true, minify: false } })
  const js = output.filter((file) => file.type === 'chunk').map(({ code }) => code).join('\n')
  const { fileName, source } = output.find((file) => file.fileName.endsWith('.css'))
  const css = source.toString()
  const html = fs.readFileSync(path.join(f.config.root, 'dist/index.html'), 'utf8')
  assert.ok(html.includes(`rel="stylesheet" href="/${fileName}"`))
  assert.match(js, /template-only/)
  assert.match(js, /options-api/)
  assert.doesNotMatch(js, /import\.meta\.hot/)
  assert.match(css, /\.only\[data-v-[\da-f]+\]/)
  assert.match(css, /button\s*\{\s*padding:\s*2px/)
  const cssVar = css.match(/var\(--([-\w]+)\)/)?.[1]
  assert.ok(cssVar && js.includes(cssVar), 'the compiled JS and CSS must use the same CSS variable')
  assert.ok(output.some((file) => file.fileName.endsWith('.js.map')))
})

test('Vize reports SFC errors and rejects unsupported modes rather than silently falling back', {
  skip: !vizeSupported,
}, async (t) => {
  const f = fixture(t)
  f.write('Broken.vue', '<script setup lang="ts">const =</script>')
  f.write('Vapor.vue', '<template vapor><p>vapor</p></template>')
  f.write('Scss.vue', '<template><p>t</p></template><style lang="scss">p { color: red }</style>')
  const server = await f.serve({ environments: {
    ...f.config.environments,
    ssr: { vue: vize },
  } })
  await assert.rejects(server.transformRequest('/Broken.vue'), /Vize compilation failed in .*Broken\.vue:\n.*does not parse/)
  await assert.rejects(server.transformRequest('/Vapor.vue'), /Vize beta does not support Vapor SFCs/)
  await assert.rejects(server.transformRequest('/Scss.vue'), /Vize beta does not support CSS preprocessors/)
  await assert.rejects(server.environments.ssr.transformRequest('/App.vue'), /Vize beta does not support server environments/)
})

test('Vize renders in Chromium and hot-reloads the component and its scoped CSS', {
  skip: !vizeSupported || process.env.NASTI_BROWSER_TESTS !== '1',
  timeout: 30000,
}, async (t) => {
  const f = fixture(t)
  const server = await f.serve()
  await server.listen(0)
  const playwright = createRequire(new URL('../playground/tanstack-react/package.json', import.meta.url))
  const browser = await playwright('playwright').chromium.launch({
    executablePath: process.env.NASTI_CHROME_PATH || undefined,
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.config.server.port}`)
  const button = page.getByRole('button')
  await button.click()
  assert.equal(await button.textContent(), '计数: 1')
  assert.equal(await button.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 0, 0)')
  let navigations = 0
  page.on('framenavigated', () => navigations++)
  f.write('App.vue', appSource.replace('计数', '更新').replace('v-bind(color)', 'blue'))
  await page.waitForFunction(() => {
    const button = document.querySelector('button')
    return button?.textContent === '更新: 0' && getComputedStyle(button).color === 'rgb(0, 0, 255)'
  }, null, { timeout: 10000 }).catch((cause) => {
    throw new Error(`Vize hot update did not reach the browser: ${errors.join('\n')}`, { cause })
  })
  assert.equal(navigations, 0)
  assert.deepEqual(errors, [])
})

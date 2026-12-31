import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { SourceMapConsumer } from 'source-map-js'

import { build, createServer, resolveConfig } from '../dist/index.js'

const sharedModule = /[\\/]shared\.ts$/

for (const callbacks of [false, true]) {
  test(`codeSplitting forwards ${callbacks ? 'callbacks' : 'RegExp groups'} to client and SSR builds`, async (t) => {
    const root = fixture(t)
    const group = {
      name: callbacks
        ? (id, context) => {
            assert.ok(context.getModuleInfo(id), 'name callback receives the module graph')
            return 'shared'
          }
        : 'shared',
      test: callbacks ? (id) => sharedModule.test(id) : sharedModule,
      priority: 20,
    }
    const config = {
      root,
      logLevel: 'silent',
      build: {
        minify: false,
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [{ name: 'fallback', test: sharedModule, priority: 10 }, group],
            },
            chunkFileNames: 'assets/chunks/[name].js',
          },
        },
      },
      environments: { ssr: { entry: 'src/main.ts' } },
    }
    const resolved = await resolveConfig(config, 'build')
    for (const environment of ['client', 'ssr']) {
      const groups =
        resolved.environments[environment].build.rolldownOptions.output.codeSplitting.groups
      assert.equal(groups[1].test, group.test, 'test must survive config merging')
      assert.equal(groups[1].name, group.name, 'name must survive config merging')
    }

    const result = await build(config)
    for (const environment of ['client', 'ssr']) {
      const chunks = result.environments[environment].filter((item) => item.type === 'chunk')
      const shared = chunks.find((chunk) => chunk.fileName === 'assets/chunks/shared.js')
      assert.ok(shared, `${environment} must emit the higher-priority manual chunk`)
      assert.ok(shared.moduleIds.some((id) => sharedModule.test(id)))
      assert.ok(chunks.some((chunk) => chunk.isEntry && chunk.imports.includes(shared.fileName)))
      assert.ok(!chunks.some((chunk) => chunk.fileName.includes('fallback')))
    }
  })
}

test('inlineChunks embeds a small shared module in lazy routes without disabling splitting', async (t) => {
  const root = fixture(t)
  fs.writeFileSync(
    path.join(root, 'src/main.ts'),
    'globalThis.loadA = () => import("./a.ts"); globalThis.loadB = () => import("./b.ts")',
  )
  for (const route of ['a', 'b']) {
    fs.writeFileSync(
      path.join(root, `src/${route}.ts`),
      `import { value } from "./shared.ts"; export const read = () => value; console.log("${route}")`,
    )
  }
  const result = await build({
    root,
    logLevel: 'silent',
    build: {
      minify: false,
      rolldownOptions: {
        preserveEntrySignatures: false,
        output: { codeSplitting: { inlineChunks: { maxSize: 1024 } } },
      },
    },
  })
  const routes = result.output.filter((chunk) => chunk.isDynamicEntry)
  assert.equal(routes.length, 2)
  for (const route of routes) assert.ok(route.moduleIds.some((id) => sharedModule.test(id)))
})

test('renderBundle sees every rendered chunk and its edits participate in hashing', async (t) => {
  const root = fixture(t)
  const render = async (label) => {
    const result = await build({
      root,
      logLevel: 'silent',
      plugins: [
        {
          name: 'fixture:edit',
          renderBundle: {
            order: 'post',
            async handler(_options, bundle) {
              assert.equal(this.environment.name, 'client')
              const entry = Object.values(bundle).find((chunk) => chunk.isEntry)
              const lazy = bundle[entry.dynamicImports[0]]
              assert.match(lazy.code, /after-renderChunk/)
              assert.match(entry.code, /first-edit/)
              return new Map([[entry.fileName, { code: entry.code.replace('first-edit', label) }]])
            },
          },
        },
        {
          name: 'fixture:collect',
          renderChunk(code, chunk) {
            if (chunk.isDynamicEntry) return `${code}\nconsole.log("after-renderChunk");`
          },
          renderBundle(_options, bundle) {
            const entry = Object.values(bundle).find((chunk) => chunk.isEntry)
            return new Map([
              [entry.fileName, { code: `${entry.code}\nconsole.log("first-edit");` }],
            ])
          },
        },
      ],
    })
    return result.output.find((chunk) => chunk.isEntry)
  }
  const a = await render('first-build')
  const b = await render('second-build')
  assert.match(a.code, /first-build/)
  assert.match(b.code, /second-build/)
  assert.notEqual(a.fileName, b.fileName)
})

test('JSDoc does not turn a CommonJS dependency into a mixed module before bundling', async (t) => {
  const root = fixture(t)
  const dependency = path.join(root, 'node_modules/counter')
  fs.mkdirSync(dependency, { recursive: true })
  fs.writeFileSync(path.join(dependency, 'package.json'), '{"name":"counter","main":"index.js"}')
  const source = `/** @license MIT */
    class Counter { #x = 42; read() { return this.#x } }
    module.exports = new Counter().read()`
  fs.writeFileSync(path.join(dependency, 'index.js'), source)
  fs.writeFileSync(path.join(root, 'src/main.ts'), `import value from 'counter'; export { value }`)
  for (const framework of ['vue', 'react', 'preact']) {
    let beforeBundling
    const { output } = await build({
      root,
      framework,
      logLevel: 'silent',
      build: { target: 'es2018', minify: false },
      plugins: [
        {
          name: 'fixture:inspect-cjs',
          transform: {
            order: 'post',
            handler(code, id) {
              if (/[\\/]counter[\\/]index\.js$/.test(id)) beforeBundling = code
            },
          },
        },
      ],
    })
    assert.equal(beforeBundling, source, framework)
    const entry = output.find((chunk) => chunk.isEntry)
    assert.doesNotMatch(entry.code, /#x|@oxc-project\/runtime/)
    assert.equal((await import(`data:text/javascript,${encodeURIComponent(entry.code)}`)).value, 42)
  }
})

test('standard decorators and accessors use embedded helpers in dev and both builds', async (t) => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, 'src/base.js'), `export class Base { accessor value = 21 }`)
  fs.writeFileSync(
    path.join(root, 'src/main.ts'),
    `
    import { Base } from './base.js'
    function double() { return { init(value: number) { return value * 2 } } }
    class Counter { @double accessor count = new Base().value }
    export const result = new Counter().count
  `,
  )
  const config = { root, logLevel: 'silent', environments: { ssr: { entry: 'src/main.ts' } } }
  const server = await createServer(config)
  t.after(() => server.close())
  assert.doesNotMatch((await server.transformRequest('/src/base.js')).code, /accessor value/)
  const { code } = await server.transformRequest('/src/main.ts')
  assert.doesNotMatch(code, /@double|accessor count/)
  const helpers = [...code.matchAll(/["'](\/@modules\/@oxc-project\/runtime\/helpers\/\w+)["']/g)]
  assert.ok(helpers.length)
  for (const [, url] of helpers) assert.ok((await server.transformRequest(url))?.code)
  assert.equal((await server.ssrLoadModule('/src/main.ts')).result, 42)
  const result = await build(config)
  for (const output of Object.values(result.environments)) {
    const entry = output.find((chunk) => chunk.isEntry)
    assert.deepEqual(entry.imports, [])
    assert.equal(
      (await import(`data:text/javascript,${encodeURIComponent(entry.code)}`)).result,
      42,
    )
  }
  const preserved = await build({
    root,
    logLevel: 'silent',
    build: { minify: false, rolldownOptions: { transform: { decorator: { lower: false } } } },
  })
  assert.match(preserved.output.find((chunk) => chunk.isEntry).code, /@double/)
})

test('unbundled helper requests share a build by virtual ID and retry failures', async (t) => {
  const server = await createServer({ root: fixture(t), logLevel: 'silent' })
  t.after(() => server.close())
  const resolver = server.environments.client.plugins.find((p) => p.name === 'nasti:resolve')
  const load = t.mock.method(resolver, 'load')
  const url = '/@modules/@oxc-project/runtime/helpers/defineProperty'
  await Promise.all([server.transformRequest(url), server.transformRequest(`${url}?one`)])
  await server.transformRequest(`${url}?two`)
  const builds = load.mock.calls.map((call) => call.result)
  assert.equal(builds.length, 3)
  assert.equal(new Set(builds).size, 1)

  const missing = '\0@oxc-project/runtime/helpers/nastiMissing'
  const failed = resolver.load(missing)
  await assert.rejects(failed)
  const retry = resolver.load(missing)
  await assert.rejects(retry)
  assert.notEqual(retry, failed)
})

for (const [framework, file] of [
  ['vue', 'main.js'],
  ['react', 'main.js'],
  ['react', 'main.ts'],
  ['react', 'main.tsx'],
]) {
  test(`${framework} dev chains plugin source maps through Oxc for ${file}`, async (t) => {
    const root = fixture(t)
    const source = 'export const original = 42'
    fs.writeFileSync(path.join(root, 'src', file), source)
    const server = await createServer({
      root,
      framework,
      react: { compiler: framework === 'react' },
      logLevel: 'silent',
      plugins: [
        {
          name: 'fixture:map',
          transform(code, id) {
            if (!id.endsWith(file)) return
            const map = {
              version: 3,
              sources: ['original.js'],
              sourcesContent: [code],
              names: [],
              mappings: ';;AAAA',
            }
            return {
              code:
                (file.endsWith('.tsx') ? '' : '/** @class */') + '\n\nexport const generated = 42',
              map: framework === 'react' ? JSON.stringify(map) : map,
            }
          },
        },
      ],
    })
    t.after(() => server.close())
    const { code, map } = await server.transformRequest(`/src/${file}`)
    const line = code.split('\n').findIndex((text) => text.includes('generated')) + 1
    const position = new SourceMapConsumer(map).originalPositionFor({ line, column: 0 })
    assert.equal(position.source, 'original.js')
    assert.equal(position.line, 1)
    assert.deepEqual(map.sourcesContent, [source])
  })
}

test('ESM and CommonJS declarations export the current Rolldown code-splitting types', (t) => {
  const root = fixture(t)
  const repo = fileURLToPath(new URL('../', import.meta.url))
  fs.mkdirSync(path.join(root, 'node_modules/@nasti-toolchain'), { recursive: true })
  fs.symlinkSync(
    repo,
    path.join(root, 'node_modules/@nasti-toolchain/nasti'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  const source = `
import { defineConfig } from '@nasti-toolchain/nasti'
import type {
  CodeSplittingOptions, CodeSplittingGroup, CodeSplittingNameFunction,
  ChunkingContext, InlineChunksOptions, NastiRolldownOptions, RenderedBundle,
} from '@nasti-toolchain/nasti'

const name: CodeSplittingNameFunction = (id, context: ChunkingContext) =>
  context.getModuleInfo(id)?.isEntry ? null : 'shared'
const group: CodeSplittingGroup = {
  name, test: /shared/, priority: 20, entriesAware: true,
}
const inlineChunks: InlineChunksOptions = { maxSize: 1024, maxDuplicatedSize: 4096 }
const options: CodeSplittingOptions = { groups: [group], minSize: 0, inlineChunks }
const output: NastiRolldownOptions['output'] = { codeSplitting: options }
defineConfig({ build: { rolldownOptions: { output } } })
defineConfig({ build: { rolldownOptions: { output: { codeSplitting: true } } } })
defineConfig({ build: { rolldownOptions: { output: { codeSplitting: false } } } })
defineConfig({ plugins: [{
  name: 'render',
  renderBundle: { order: 'post', handler(options, chunks) {
    const bundle: RenderedBundle = chunks
    const chunk = Object.values(bundle)[0]
    const name: string = this.environment.name
    // @ts-expect-error rendered code is a string
    const invalid: number = chunk.code
    return new Map([[chunk.fileName, { code: chunk.code + '//' + options.format + name }]])
  } },
}] })
// @ts-expect-error size thresholds must not be typed as any
const invalid: CodeSplittingOptions = { minSize: 'large' }
// @ts-expect-error name callbacks must return a chunk name or nullish value
const invalidName: CodeSplittingNameFunction = () => 42
`
  const files = ['types.mts', 'types.cts'].map((name) => path.join(root, name))
  for (const file of files) fs.writeFileSync(file, source)
  const require = createRequire(import.meta.url)
  execFileSync(
    process.execPath,
    [
      path.resolve(
        path.dirname(require.resolve('typescript/package.json')),
        require('typescript/package.json').bin.tsc,
      ),
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      '--target',
      'ES2022',
      ...files,
    ],
    { cwd: root, stdio: 'pipe' },
  )
})

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-code-splitting-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(path.join(root, 'package.json'), '{"private":true,"type":"module"}')
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<script type="module" src="/src/main.ts"></script>',
  )
  fs.writeFileSync(path.join(root, 'src/shared.ts'), 'export const value = { answer: 42 }')
  fs.writeFileSync(
    path.join(root, 'src/main.ts'),
    'import { value } from "./shared.ts"; globalThis.__read = () => value.answer; globalThis.__lazy = () => import("./lazy.ts")',
  )
  fs.writeFileSync(
    path.join(root, 'src/lazy.ts'),
    'import { value } from "./shared.ts"; export const read = () => value.answer',
  )
  return root
}

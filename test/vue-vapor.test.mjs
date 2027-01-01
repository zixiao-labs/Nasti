import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'

import { version as compilerVersion } from '@vue/compiler-sfc'
import { createServer } from '../dist/index.js'

const VAPOR_BETA_WARNING = `Vapor is currently a beta feature in Vue and may contain bugs; the current beta version is v${compilerVersion}.`

const MISMATCHED_RUNTIME_VERSION = '3.6.0-rc.18'
const VAPOR_VERSION_WARNING =
  `[nasti:vue] Vapor Mode found vue@${MISMATCHED_RUNTIME_VERSION} in the application, ` +
  `but Nasti uses @vue/compiler-sfc@${compilerVersion}. ` +
  `Pin the application's Vue runtime to ${compilerVersion} to match the compiler.`

function createFixture(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ private: true }))
  fs.mkdirSync(path.join(root, 'src'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function writeVueManifest(root, version) {
  const vueDir = path.join(root, 'node_modules/vue')
  fs.mkdirSync(vueDir, { recursive: true })
  fs.writeFileSync(path.join(vueDir, 'package.json'), JSON.stringify({ name: 'vue', version }))
}

function createCapturingLogger() {
  const warnings = []
  const warningOptions = []
  return {
    warnings,
    warningOptions,
    logger: {
      hasWarned: false,
      info() {},
      warn(msg) {
        this.hasWarned = true
        warnings.push(msg)
      },
      warnOnce(msg, options) {
        if (warnings.includes(msg)) return
        this.hasWarned = true
        warnings.push(msg)
        warningOptions.push(options)
      },
      error() {},
      clearScreen() {},
      hasErrorLogged() {
        return false
      },
    },
  }
}

test('Vue and Vapor SFCs only receive a scope ID when a style is scoped', async (t) => {
  const root = createFixture(t, 'nasti-vue-scope-')
  const template = '<template><view class="box">hello</view></template>'
  const globalStyle = '<style>.box { color: red }</style>'
  const scopedStyle = '<style scoped>.box { padding: 2px }</style>'
  fs.writeFileSync(path.join(root, 'src/Plain.vue'), template + globalStyle)
  fs.writeFileSync(path.join(root, 'src/Mixed.vue'), template + globalStyle + scopedStyle)
  fs.writeFileSync(path.join(root, 'src/Only.vue'), '<template vapor><div>hello</div></template>')

  const server = await createServer({ root, framework: 'vue', logLevel: 'silent' })
  t.after(() => server.close())

  // HMR reads the previous ID, but unscoped components must not assign one.
  const scopeMarker = /__scopeId\s*=(?!=)|data-v-/
  const plain = await server.transformRequest('/src/Plain.vue')
  assert.doesNotMatch(plain.code, scopeMarker)
  assert.match(plain.code, /__hmrId/)
  const only = await server.transformRequest('/src/Only.vue')
  assert.doesNotMatch(only.code, scopeMarker)

  const mixed = await server.transformRequest('/src/Mixed.vue')
  const scopeId = mixed.code.match(/__scopeId\s*=\s*"(data-v-\w+)"/)?.[1]
  assert.ok(scopeId)
  const scoped = await server.transformRequest('/src/Mixed.vue?vue&type=style&index=1&lang.css')
  assert.ok(scoped.code.includes(`.box[${scopeId}]`))
})

test('Vue Vapor Mode compiles script setup vapor SFCs and emits beta warnings', async (t) => {
  const root = createFixture(t, 'nasti-vue-vapor-')
  writeVueManifest(root, compilerVersion)
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<div id="app"></div><script type="module" src="/src/App.vue"></script>',
  )
  fs.writeFileSync(
    path.join(root, 'src/App.vue'),
    [
      '<script setup vapor>',
      "import { ref } from 'vue'",
      'const count = ref(0)',
      '</script>',
      '<template><button @click="count++">{{ count }}</button></template>',
    ].join('\n'),
  )

  const { logger, warnings, warningOptions } = createCapturingLogger()
  const server = await createServer({
    root,
    framework: 'vue',
    logLevel: 'silent',
    customLogger: logger,
  })
  await server.listen(0)
  t.after(() => server.close())

  const result = await server.transformRequest('/src/App.vue')
  assert.ok(result?.code)
  assert.match(result.code, /__vapor:\s*true/)
  assert.match(result.code, /\/@modules\/vue|from ['"]vue['"]/)
  assert.match(result.code, /_template\(/)
  assert.ok(result.code.includes(`console.warn(${JSON.stringify(VAPOR_BETA_WARNING)})`))
  assert.equal(warnings.filter((msg) => msg === VAPOR_BETA_WARNING).length, 1)

  // 同一会话再次转换不应重复终端警告
  await server.transformRequest('/src/App.vue?t=2')
  assert.deepEqual(warnings, [VAPOR_BETA_WARNING])
  assert.deepEqual(warningOptions, [{ stream: 'stdout' }])
})

test('Vue Vapor beta notice is printed once on stdout, not stderr', (t) => {
  const root = createFixture(t, 'nasti-vapor-stdout-')
  fs.writeFileSync(path.join(root, 'src/App.vue'), '<template vapor><p>Beta</p></template>')
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { createServer } from ${JSON.stringify(new URL('../dist/index.js', import.meta.url).href)};
    const server = await createServer({ root: ${JSON.stringify(root)}, framework: 'vue', logLevel: 'warn' });
    try {
      await server.transformRequest('/src/App.vue');
      await server.transformRequest('/src/App.vue?t=2');
    } finally { await server.close(); }
  `,
    ],
    { encoding: 'utf8', timeout: 10000 },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.split(VAPOR_BETA_WARNING).length - 1, 1)
  assert.ok(!result.stderr.includes(VAPOR_BETA_WARNING))
})

test('template-only and forced Vapor SFCs compile and report a runtime mismatch once', async (t) => {
  const root = createFixture(t, 'nasti-vue-vapor-force-')
  writeVueManifest(root, MISMATCHED_RUNTIME_VERSION)
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<div id="app"></div><script type="module" src="/src/App.vue"></script>',
  )
  fs.writeFileSync(
    path.join(root, 'src/Only.vue'),
    '<template vapor><div>hi</div><p>there</p></template>',
  )
  fs.writeFileSync(
    path.join(root, 'src/Forced.vue'),
    [
      '<script setup>',
      "import { ref } from 'vue'",
      'const n = ref(1)',
      '</script>',
      '<template><p>{{ n }}</p></template>',
    ].join('\n'),
  )

  const { logger, warnings } = createCapturingLogger()
  const server = await createServer({
    root,
    framework: 'vue',
    logLevel: 'silent',
    customLogger: logger,
    environments: {
      client: {
        vue: {
          features: { vapor: true },
        },
      },
    },
  })
  await server.listen(0)
  t.after(() => server.close())

  const only = await server.transformRequest('/src/Only.vue')
  assert.ok(only?.code)
  assert.match(only.code, /__vapor:\s*true/)
  // The compiler returns all fragment roots for the runtime to handle.
  assert.match(only.code, /return \[n0, n1\]/)
  assert.match(only.code, /console\.warn\(/)

  const forced = await server.transformRequest('/src/Forced.vue')
  assert.ok(forced?.code)
  assert.match(forced.code, /__vapor:\s*true/)
  assert.match(forced.code, /console\.warn\(/)

  assert.deepEqual(warnings, [VAPOR_BETA_WARNING, VAPOR_VERSION_WARNING])
})

test('a Vue alias is not diagnosed using the installed Vue package version', async (t) => {
  const root = createFixture(t, 'nasti-vue-vapor-alias-')
  writeVueManifest(root, MISMATCHED_RUNTIME_VERSION)
  fs.writeFileSync(path.join(root, 'src/App.vue'), '<template vapor><p>Beta</p></template>')
  const vueAlias = path.join(root, 'src/vendor-vue.js')
  fs.writeFileSync(vueAlias, 'export const version = ' + JSON.stringify(compilerVersion))

  const { logger, warnings } = createCapturingLogger()
  const server = await createServer({
    root,
    framework: 'vue',
    logLevel: 'silent',
    customLogger: logger,
    resolve: { alias: { vue: vueAlias } },
  })
  t.after(() => server.close())

  const result = await server.transformRequest('/src/App.vue')
  assert.match(result?.code, /__vapor:\s*true/)
  assert.deepEqual(warnings, [VAPOR_BETA_WARNING])
})

test('non-vapor Vue SFCs do not emit Vapor warnings even with different versions', async (t) => {
  const root = createFixture(t, 'nasti-vue-no-vapor-')
  writeVueManifest(root, MISMATCHED_RUNTIME_VERSION)
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<div id="app"></div><script type="module" src="/src/App.vue"></script>',
  )
  fs.writeFileSync(
    path.join(root, 'src/App.vue'),
    [
      '<script setup>',
      "import { ref } from 'vue'",
      'const count = ref(0)',
      '</script>',
      '<template><button>{{ count }}</button></template>',
    ].join('\n'),
  )

  const { logger, warnings } = createCapturingLogger()
  const server = await createServer({
    root,
    framework: 'vue',
    logLevel: 'silent',
    customLogger: logger,
  })
  await server.listen(0)
  t.after(() => server.close())

  const result = await server.transformRequest('/src/App.vue')
  assert.ok(result?.code)
  assert.doesNotMatch(result.code, /__vapor:\s*true/)
  assert.doesNotMatch(result.code, /console\.warn\(/)
  assert.deepEqual(warnings, [])
})

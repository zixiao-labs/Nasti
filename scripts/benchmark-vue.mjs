import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { build, createServer } from '../dist/index.js'

const require = createRequire(import.meta.url)
const [count = 300, runs = 7] = process.argv.slice(2).map(Number)
assert.ok(
  [count, runs].every((n) => Number.isSafeInteger(n) && n > 0),
  'Usage: pnpm benchmark:vue [sfc-count] [runs]',
)

const compilers = ['vue', 'vize']
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nasti-vue-bench-')))
const names = Array.from({ length: count }, (_, i) => `Component${i}`)
const write = (file, contents) => fs.writeFileSync(path.join(root, file), contents)
const config = (compiler) => ({
  root,
  framework: 'vue',
  logLevel: 'silent',
  build: { sourcemap: false },
  environments: { client: { vue: { compiler } } },
})

const scenarios = {
  async 'dev first transform'(compiler) {
    const server = await createServer(config(compiler))
    try {
      const start = performance.now()
      for (const name of names) {
        const url = `/${name}.vue`
        assert.ok((await server.transformRequest(url))?.code.includes('export default'))
        assert.ok(
          (await server.transformRequest(`${url}?vue&type=style&index=0&lang.css`))?.code.includes(
            'data-v-',
          ),
        )
      }
      return performance.now() - start
    } finally {
      await server.close()
    }
  },
  async 'production build'(compiler) {
    const start = performance.now()
    const { output } = await build(config(compiler))
    const elapsed = performance.now() - start
    assert.ok(
      output.some(
        (file) => file.fileName.endsWith('.css') && String(file.source).includes('data-v-'),
      ),
    )
    return elapsed
  },
}

function writeComponents(sample) {
  for (const [i, name] of names.entries()) {
    write(
      `${name}.vue`,
      `
<script setup lang="ts">
import { computed, ref } from 'vue'
const count = ref<number>(0)
const rows = computed(() => Array.from({ length: 6 }, (_, id) => ({ id, value: id + count.value })))
</script>
<template>
  <section class="panel">
    <h2>Component ${i} (${sample})</h2>
    <button @click="count++">Count: {{ count }}</button>
    <ul v-if="rows.length"><li v-for="row in rows" :key="row.id">{{ row.value }}</li></ul>
  </section>
</template>
<style scoped>
.panel { display: grid; gap: 0.5rem }
.panel button:hover { background: #eee }
</style>
`,
    )
  }
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const median = (sorted[Math.floor(runs / 2)] + sorted[Math.floor((runs - 1) / 2)]) / 2
  return { median, range: `${sorted[0].toFixed(1)}–${sorted.at(-1).toFixed(1)}` }
}

try {
  for (const dependency of ['vue', '@vizejs/native']) {
    const target = path.dirname(require.resolve(`${dependency}/package.json`))
    const link = path.join(root, 'node_modules', dependency)
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(target, link, 'junction')
  }
  write('package.json', JSON.stringify({ private: true, dependencies: { vue: '*' } }))
  write(
    'index.html',
    '<!doctype html><html><head></head><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>',
  )
  write(
    'main.js',
    [
      "import { createApp, h } from 'vue'",
      ...names.map((name) => `import ${name} from './${name}.vue'`),
      `createApp({ render: () => [${names.join(',')}].map((component) => h(component)) }).mount('#app')`,
    ].join('\n'),
  )

  console.log(`${os.cpus()[0].model}, ${process.platform}/${process.arch}, Node ${process.version}`)
  console.log(`${count} SFCs, ${runs} measured runs + 1 warm-up per compiler, no sourcemaps`)
  console.log(
    `compiler-sfc ${require('@vue/compiler-sfc/package.json').version} vs Vize ${require('@vizejs/native/package.json').version}`,
  )
  for (const [phase, [scenario, measure]] of Object.entries(scenarios).entries()) {
    const samples = { vue: [], vize: [] }
    for (let i = 0; i <= runs; i++) {
      // Same inputs for both compilers, but no whole-source parse cache hits across samples.
      writeComponents(`${phase}-${i}`)
      for (const compiler of i % 2 ? [...compilers].reverse() : compilers) {
        const elapsed = await measure(compiler)
        if (i !== 0) samples[compiler].push(elapsed)
      }
    }
    const { vue, vize } = Object.fromEntries(compilers.map((name) => [name, stats(samples[name])]))
    console.log(
      `${scenario}: compiler-sfc ${vue.median.toFixed(1)} ms (${vue.range}), ` +
        `Vize ${vize.median.toFixed(1)} ms (${vize.range}), ${(vue.median / vize.median).toFixed(2)}× speedup`,
    )
  }
} finally {
  fs.rmSync(root, { force: true, recursive: true })
}

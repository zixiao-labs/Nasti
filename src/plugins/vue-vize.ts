import { createRequire } from 'node:module'
import path from 'node:path'
import type { SfcCompileResultNapi } from '@vizejs/native'
import type { ResolvedConfig, VueEnvironmentOptions } from '../types.js'

type VizeNative = typeof import('@vizejs/native')

const VIZE_PACKAGE = '@vizejs/native'
const VIZE_INSTALL = `Install it in the consuming project: npm install -D --save-exact ${VIZE_PACKAGE}@0.878.0`
const VIZE_BETA_WARNING =
  '[nasti:vue] The Vize compiler is in beta and is not recommended for production.'

export function createVizeCompiler(
  config: ResolvedConfig,
  environmentName: string,
  options: VueEnvironmentOptions,
) {
  const requireFromRoot = createRequire(path.join(config.root, 'package.json'))
  const isProd = config.command === 'build'
  let native: VizeNative | undefined

  return (source: string, filename: string, scopeId: string, sourceMap: boolean) => {
    const unsupported = (detail: string): never => {
      throw new Error(
        `[nasti:vue] Vize beta does not support ${detail} in ${filename}. Use vue.compiler: 'vue' in "${environmentName}".`,
      )
    }
    if (config.environments[environmentName]?.consumer !== 'client') {
      unsupported('server environments')
    }
    if (options.features?.vapor) unsupported('vue.features.vapor')
    for (const key of [
      'parse',
      'script',
      'template',
      'style',
      'transformTemplate',
      'transformStyle',
    ] as const) {
      if (options[key] != null) unsupported(`vue.${key}`)
    }

    if (!native) {
      const [major, minor] = process.versions.node.split('.').map(Number)
      if (major < 22 || (major === 22 && minor < 12)) {
        throw new Error(
          "[nasti:vue] The Vize beta requires Node.js 22.12 or later. Use vue.compiler: 'vue' to stay on Node.js 20.",
        )
      }
      try {
        const binding = requireFromRoot(VIZE_PACKAGE) as VizeNative
        if (
          ![
            binding.parseSfc,
            binding.compileSfc,
            binding.scopeViteCssForPipeline,
            binding.transformViteCssVarsForPipeline,
          ].every((api) => typeof api === 'function')
        ) {
          throw new Error('Incompatible Vize native API')
        }
        native = binding
      } catch (cause) {
        throw new Error(
          `[nasti:vue] Unable to load ${VIZE_PACKAGE} for the Vize beta. ${VIZE_INSTALL}`,
          { cause },
        )
      }
    }

    config.logger.warnOnce(VIZE_BETA_WARNING)
    const { parseSfc, compileSfc, scopeViteCssForPipeline, transformViteCssVarsForPipeline } =
      native
    const parsed = parseSfc(source, { filename, includeAttrs: true })
    const scripts = [parsed.script, parsed.scriptSetup]
    const blocks = [parsed.template, ...scripts, ...parsed.styles]
    if (blocks.some((block) => block?.attrs?.some(({ name }) => name === 'src'))) {
      unsupported('external SFC blocks (src)')
    }
    if (blocks.some((block) => block?.attrs?.some(({ name }) => name === 'vapor'))) {
      unsupported('Vapor SFCs')
    }
    if (parsed.customBlocks.length) unsupported('custom SFC blocks')
    if (parsed.template?.lang && parsed.template.lang !== 'html')
      unsupported('template preprocessors')
    if (scripts.some((script) => script?.lang && !['js', 'ts'].includes(script.lang))) {
      unsupported('script languages other than JS and TS')
    }
    if (parsed.styles.some((style) => style.lang && style.lang !== 'css'))
      unsupported('CSS preprocessors')
    if (parsed.styles.some((style) => style.attrs?.some(({ name }) => name === 'module'))) {
      unsupported('CSS Modules')
    }

    const compiled = compileSfc(source, {
      filename,
      scopeId,
      isProd,
      inlineTemplate: true,
      sourceMap,
      templateSourceMap: sourceMap,
    })
    if (compiled.errors.length) {
      throw new Error(
        `[nasti:vue] Vize compilation failed in ${filename}:\n${compiled.errors.join('\n')}`,
      )
    }
    for (const warning of compiled.warnings) {
      config.logger.warnOnce(`[nasti:vue] Vize warning in ${filename}: ${warning}`)
    }

    const { code, component } = bindComponent(compiled, filename)
    const styles = compiled.styles.map(({ content, scoped }) => {
      const css = scoped ? scopeViteCssForPipeline(content, scopeId) : content
      return transformViteCssVarsForPipeline(css, scopeId, isProd ? filename : undefined)
    })
    return {
      code:
        code +
        (compiled.hasScoped ? `\n${component}.__scopeId = ${JSON.stringify(scopeId)}\n` : ''),
      component,
      styles,
      map: compiled.map,
      dependencies: compiled.dependencies,
    }
  }
}

function bindComponent(compiled: SfcCompileResultNapi, filename: string) {
  const { code, moduleShape: shape } = compiled
  if (shape?.defaultExportIsSfcMain && shape.defaultExportLocal) {
    return { code, component: shape.defaultExportLocal }
  }
  const component = '__sfc__'
  if (shape?.hasNamedRenderExport && !shape.hasDefaultExport) {
    return {
      code: `${code}\nconst ${component} = { render }\nexport default ${component}\n`,
      component,
    }
  }
  if (shape?.defaultExportStart != null && shape.defaultExportKeywordEnd != null) {
    // Vize returns UTF-8 byte offsets; use UTF-16 offsets for slicing JS strings.
    const bytes = Buffer.from(code)
    const start = bytes.subarray(0, shape.defaultExportStart).toString().length
    const end = bytes.subarray(0, shape.defaultExportKeywordEnd).toString().length
    if (code.slice(start, end) === 'export default') {
      // Same width as `export default` so the native source map still applies.
      const bound = `${code.slice(0, start)}const ${component}=${code.slice(end)}`
      return { code: `${bound}\nexport default ${component}\n`, component }
    }
  }
  throw new Error(
    `[nasti:vue] Vize returned an unsupported component export in ${filename}. Use vue.compiler: 'vue'.`,
  )
}

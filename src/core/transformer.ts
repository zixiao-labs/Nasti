// OXC Transform 封装 - 高性能 TS/JSX/TSX 转译
import { transformSync, type TransformOptions as OxcTransformOptions } from 'rolldown/utils'
import { SourceMapConsumer, SourceMapGenerator } from 'source-map-js'
import type { ReactFileFilter, ResolvedConfig, ResolvedReactOptions } from '../types.js'

export interface TransformOptions {
  jsx?: boolean
  jsxRuntime?: 'automatic' | 'classic'
  jsxImportSource?: string
  preserveJsx?: boolean
  typescript?: boolean
  sourcemap?: boolean
  inputMap?: OxcTransformOptions['inputMap']
  reactRefresh?: boolean
  build?: ResolvedConfig['build']
  target?: string | string[]
}

export interface TransformOutput {
  code: string
  map: string | null
}

export interface ReactTransformOptions {
  react: ResolvedReactOptions
  consumer: 'client' | 'server'
  development: boolean
  reactRefresh?: boolean
  sourcemap?: boolean
  inputMap?: TransformOptions['inputMap']
  build: ResolvedConfig['build']
  target?: string | string[]
  onWarning?: (message: string) => void
}

const JS_EXTENSIONS = /\.(js|mjs|cjs)$/
const TS_EXTENSIONS = /\.(ts|mts|cts)$/
const JSX_EXTENSIONS = /\.(jsx|tsx)$/
const VUE_EXTENSION = /\.vue$/
const SVELTE_EXTENSION = /\.svelte$/

// Only a prefilter: Oxc, not the regexp, decides what is a decorator.
function mayHaveDecorators(code: string): boolean {
  return (code.includes('@') || code.includes('accessor')) && /\bclass\b/.test(code)
}

/** Rolldown already lowers plain JS with the configured target and module kind.
 * Pre-transforming it based on a JSDoc match can inject ESM imports into CommonJS. */
export function shouldPreTransform(id: string): boolean {
  return TS_EXTENSIONS.test(id) || JSX_EXTENSIONS.test(id)
}

/** Standalone dev transforms have no subsequent Rolldown pass. */
export function shouldTransform(id: string, code: string): boolean {
  return shouldPreTransform(id) || (JS_EXTENSIONS.test(id) && mayHaveDecorators(code))
}

/** Plugin maps may be serialized; Oxc requires a v3 map object. */
export function pluginInputMap(map: unknown): TransformOptions['inputMap'] {
  if (typeof map === 'string') {
    try {
      map = JSON.parse(map)
    } catch {
      return undefined
    }
  }
  const value = map as TransformOptions['inputMap']
  if (value?.version !== 3 || !Array.isArray(value.sources) || typeof value.mappings !== 'string') {
    return undefined
  }
  return {
    ...value,
    names: value.names ?? [],
    // The native binding accepts strings only, while plugins may omit individual sources.
    sourcesContent: value.sourcesContent?.map((source) => source ?? ''),
  }
}

/**
 * Transpile source with OXC, selecting TypeScript and JSX handling by filename.
 * `preserveJsx` leaves JSX for a later compiler; sourcemaps default to enabled.
 * @returns An object with transformed code and a JSON source map (null if absent).
 * @throws Reported diagnostics become an error with the filename and messages;
 * other OXC errors propagate unchanged.
 */
export function transformCode(
  filename: string,
  code: string,
  options: TransformOptions = {},
): TransformOutput {
  const isTS = TS_EXTENSIONS.test(filename) || filename.endsWith('.tsx')
  const isJSX = JSX_EXTENSIONS.test(filename)
  const transform = options.build?.rolldownOptions.transform

  const result = transformSync(filename, code, {
    // A side-effect-only browser module still needs ESM imports for Oxc helpers.
    sourceType: !/\.c[jt]s$/.test(filename) && mayHaveDecorators(code) ? 'module' : undefined,
    typescript: isTS ? {} : undefined,
    jsx: options.preserveJsx
      ? 'preserve'
      : options.jsx || isJSX
        ? {
            runtime: options.jsxRuntime ?? 'automatic',
            importSource: options.jsxImportSource ?? 'react',
            refresh: options.reactRefresh ?? false,
          }
        : undefined,
    sourcemap: options.sourcemap ?? true,
    inputMap: options.inputMap,
    target: options.target ?? transform?.target ?? options.build?.target,
    decorator: transform?.decorator,
  })

  if (result.errors.length > 0) {
    const msg = result.errors.map((error) => error.message).join('\n')
    throw new Error(`OXC transform failed for ${filename}:\n${msg}`)
  }

  return {
    code: result.code,
    map: result.map ? JSON.stringify(result.map) : null,
  }
}

/** 与 @vitejs/plugin-react 一致的线性预筛选，宁可误报也不漏掉组件或 Hook。 */
export const defaultReactCompilerCodeFilter = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/

let reactCompilerImplementation: typeof import('oxc-transform-react') | undefined

/**
 * React 专用转换入口。默认仍走既有同步 OXC 管线；仅在显式开启 Compiler 时
 * 加载可选的原生编译器，并且只对 client consumer 启用 memo 编译。
 */
export async function transformReactCode(
  filename: string,
  code: string,
  options: ReactTransformOptions,
): Promise<TransformOutput | null> {
  if (!matchesReactFilter(filename, options.react.include, options.react.exclude)) {
    return null
  }

  if (!shouldTransform(filename, code)) return null
  if (!options.react.compiler || JS_EXTENSIONS.test(filename)) {
    return transformCode(filename, code, {
      build: options.build,
      sourcemap: options.sourcemap,
      inputMap: options.inputMap,
      jsxRuntime: options.react.jsxRuntime,
      jsxImportSource: options.react.jsxImportSource,
      reactRefresh: options.reactRefresh,
      target: options.target,
    })
  }

  const compiler = await loadReactCompiler()
  const compilerOptions = options.react.compiler
  const shouldCompile =
    options.consumer === 'client' &&
    (compilerOptions.compilationMode === 'annotation'
      ? /['"]use memo['"]/.test(code)
      : defaultReactCompilerCodeFilter.test(code))
  const result = await compiler.transform(cleanTransformId(filename), code, {
    jsx: {
      runtime: options.react.jsxRuntime,
      development: options.development,
      importSource: options.react.jsxImportSource,
      refresh: options.consumer === 'client' && !!options.reactRefresh,
    },
    reactCompiler: shouldCompile
      ? (compilerOptions as import('oxc-transform-react').ReactCompilerOptions)
      : false,
    sourcemap: options.sourcemap ?? true,
  })
  const diagnostics = result.errors.map(
    (error) => `${error.message}${error.codeframe ? `\n${error.codeframe}` : ''}`,
  )
  if (result.fatal) {
    throw new Error(diagnostics.join('\n\n') || `React Compiler transform failed for ${filename}`)
  }
  for (const diagnostic of diagnostics) options.onWarning?.(diagnostic)
  // oxc-transform-react strips TS/JSX but has no target or decorator options.
  // Preserve its mappings when lowering syntax left in the generated JS.
  const output = mayHaveDecorators(result.code)
    ? transformCode(cleanTransformId(filename), result.code, {
        build: options.build,
        target: options.target,
        sourcemap: options.sourcemap,
        inputMap: result.map ?? undefined,
        preserveJsx: true,
      })
    : { code: result.code, map: result.map ? JSON.stringify(result.map) : null }

  // Unlike transformSync, React Compiler has no inputMap option.
  if (output.map && options.inputMap) {
    try {
      const compiled = new SourceMapConsumer(output.map)
      if (compiled.sources.length === 1) {
        const generator = SourceMapGenerator.fromSourceMap(compiled)
        const input = new SourceMapConsumer(JSON.stringify(options.inputMap))
        generator.applySourceMap(input, compiled.sources[0])
        output.map = generator.toString()
      }
    } catch (error) {
      options.onWarning?.(`Could not chain the plugin source map for ${filename}: ${error}`)
    }
  }
  return output
}

export function matchesReactFilter(
  id: string,
  include: ReactFileFilter,
  exclude: ReactFileFilter,
): boolean {
  const cleanId = cleanTransformId(id)
  return matchesFilter(cleanId, include) && !matchesFilter(cleanId, exclude)
}

function matchesFilter(id: string, filter: ReactFileFilter): boolean {
  const patterns = Array.isArray(filter) ? filter : [filter]
  return patterns.some((pattern) => {
    if (pattern instanceof RegExp) {
      pattern.lastIndex = 0
      return pattern.test(id)
    }
    if (!pattern.includes('*')) return id.includes(pattern)
    const expression = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '\0')
      .replace(/\*/g, '[^/]*')
      .replace(/\0/g, '.*')
    return new RegExp(`^${expression}$`).test(id)
  })
}

function cleanTransformId(id: string): string {
  return id.split(/[?#]/, 1)[0]
}

async function loadReactCompiler(): Promise<typeof import('oxc-transform-react')> {
  if (reactCompilerImplementation) return reactCompilerImplementation
  try {
    reactCompilerImplementation = await import('oxc-transform-react')
    return reactCompilerImplementation
  } catch (error) {
    throw new Error(
      '[nasti] React Compiler requires the optional "oxc-transform-react" package. ' +
        'Install it before setting react.compiler.' +
        (error instanceof Error ? `\n${error.message}` : ''),
    )
  }
}

/** 获取文件的模块类型 */
export function getModuleType(
  id: string,
): 'ts' | 'tsx' | 'js' | 'jsx' | 'css' | 'json' | 'vue' | 'svelte' | 'asset' {
  if (id.endsWith('.tsx')) return 'tsx'
  if (id.endsWith('.ts') || id.endsWith('.mts')) return 'ts'
  if (id.endsWith('.jsx')) return 'jsx'
  if (id.endsWith('.css')) return 'css'
  if (id.endsWith('.json')) return 'json'
  if (VUE_EXTENSION.test(id)) return 'vue'
  if (SVELTE_EXTENSION.test(id)) return 'svelte'
  if (JS_EXTENSIONS.test(id)) return 'js'
  return 'asset'
}

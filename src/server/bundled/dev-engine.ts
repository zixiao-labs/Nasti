// 完整打包模式 / Full Bundle Mode（NASTI_2.0_PLAN.md §2.5，opt-in）
//
// `experimental.bundledDev`（CLI `--bundle`）把 unbundled 的 transform+sirv
// 管线换成长驻 Rolldown DevEngine：整体打包 client 环境，产物存内存 Map
//（**非 memfs**，避免 native / WASM binding 行为差异），经
// memory-files 中间件服务；HMR 由 onHmrUpdates 的 Changed/FullReload 驱动。
//
// 复用 Rolldown 内置的 DefaultDevRuntime。它省略查询参数 g，由引擎使用
// 上次成功输出的代次，因此无需向页面另行注入 hmrGeneration。协议：
//   server→client: {type:'connected'} / {type:'hmr:update', changedIds, staleIds, gen} /
//                  {type:'hmr:reload'}
//   client→server: {type:'hmr:invalidate', moduleId}
//   ws 连接带 ?clientId=<uuid>（runtime 生成，多 tab 各自独立）
//
// Rolldown 1.5 起由客户端按模块编号拉取补丁和懒加载模块。默认运行时收到
// Changed 会标记过期模块并刷新页面；没有自定义 HMR 边界遍历。
//
// React Fast Refresh：复用 rolldown 原生 `viteReactRefreshWrapperPlugin`
//（计划 §2.5 ✓核实）。契约（由版本锁定与 smoke test 保护）：
//   1. wrapper 在插件 transform 阶段看到 **已含 `$RefreshReg$(` 的代码**才激活
//      → refresh 注册转换必须在它之前的 JS 插件里完成（input 级 transform.jsx
//      在插件链之后才跑，wrapper 看不到）—— createBundledOxcRefreshPlugin。
//   2. wrapper 产出 `import * as RefreshRuntime from "/@react-refresh"` 并调用
//      registerExportsForReactRefresh / validateRefreshBoundaryAndEnqueueUpdate
//      （plugin-react 扩展 API，react-refresh 本体没有）→ 由
//      createReactRefreshRuntimePlugin 在 **bundle 内**提供该虚拟模块。
//   3. wrapper 校验 `window.$RefreshReg$` → preamble 以 bundle 内虚拟模块的
//      形式注入为各入口的**第一个 import**（不能走 HTML 内联 script——那会经
//      unbundled 中间件加载出第二个 runtime 实例，refresh 注册表分裂失效）。
//
// 仅 client 环境（同 Vite FullBundleDevEnvironment）；unbundled 保持默认。
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { WebSocketServer as WsServer } from 'ws'
import pc from 'picocolors'
import type { IncomingMessage, ServerResponse, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'
import { dev, viteReactRefreshWrapperPlugin } from 'rolldown/experimental'
import type { RolldownOutput } from 'rolldown'
import type { ResolvedConfig } from '../../types.js'
import type { NastiEnvironment } from '../../core/environment.js'
import {
  getRolldownOptions,
  replaceEntryScript,
  resolveClientEntries,
  toRolldownPlugins,
} from '../../build/index.js'
import { processHtml } from '../../plugins/html.js'
import { readDevHtml } from '../static.js'
import { devFileAccessPlugin } from '../fs-allow.js'
import { createPatchHandler } from './patch.js'
import { transformReactCode } from '../../core/transformer.js'
import { getReactRefreshRuntimeEsm } from '../middleware.js'
import { createDebugger } from '../../core/debug.js'

const debug = createDebugger('nasti:bundled')

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
}

/** 内存产物存储（普通 Map，Vite MemoryFiles 同款做法） */
class MemoryFiles {
  private files = new Map<string, { content: string | Uint8Array; etag: string }>()

  set(fileName: string, content: string | Uint8Array): void {
    const etag = `"${crypto.createHash('sha1').update(content).digest('base64').slice(0, 27)}"`
    this.files.set(fileName, { content, etag })
  }

  get(fileName: string) {
    return this.files.get(fileName)
  }
}

export interface BundledDevOptions {
  config: ResolvedConfig
  clientEnv: NastiEnvironment
  httpServer: HttpServer
}

export interface BundledDevServer {
  /** connect 中间件：内存产物 + index.html + 懒编译端点 */
  middleware: (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void
  close: () => Promise<void>
}

export async function createBundledDevServer(opts: BundledDevOptions): Promise<BundledDevServer> {
  const { config, clientEnv, httpServer } = opts
  const logger = config.logger

  const root = fs.realpathSync.native(config.root)
  const html = await readDevHtml(root, config.environments.client?.html)
  const entryPoints = resolveClientEntries(config, html)
  if (entryPoints.length === 0) {
    throw new Error('No entry point found. Add a <script> tag to index.html or create src/main.ts')
  }

  const memoryFiles = new MemoryFiles()
  /** entry facadeModuleId（绝对路径）→ 内存产物 fileName（assets/main.js） */
  const entryFileNames = new Map<string, string>()
  const wss = new WsServer({ noServer: true })

  function storeOutput(result: RolldownOutput) {
    for (const file of result.output) {
      memoryFiles.set(file.fileName, file.type === 'chunk' ? file.code : file.source)
      if (file.type === 'chunk' && file.isEntry && file.facadeModuleId) {
        entryFileNames.set(file.facadeModuleId, file.fileName)
      }
    }
  }

  // 复用多环境 builder 的 per-env 选项装配（含插件转发表 / define / resolve）
  // React Fast Refresh 三件套：
  //   refresh runtime 虚拟模块 + 入口 preamble → OXC refresh 注册转换 →
  //   Nasti 插件 → 原生 wrapper（必须在 OXC 之后才能看到 $RefreshReg$ 调用）
  const useReactRefresh = config.framework === 'react' && config.server.hmr !== false
  const rolldownPlugins = [
    devFileAccessPlugin(root),
    ...(useReactRefresh
      ? [createReactRefreshRuntimePlugin(entryPoints), createBundledOxcRefreshPlugin(config)]
      : []),
    ...toRolldownPlugins(clientEnv.plugins, clientEnv),
    ...(useReactRefresh
      ? [
          viteReactRefreshWrapperPlugin({
            cwd: config.root,
            include: [/\.[jt]sx(\?.*)?$/],
            exclude: [/node_modules/],
            jsxImportSource: 'react',
            reactRefreshHost: '',
          }),
        ]
      : []),
  ]
  const { inputOptions, outputOptions } = getRolldownOptions(
    clientEnv,
    entryPoints,
    rolldownPlugins,
  )

  let fullReloadTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleFullReload = () => {
    if (fullReloadTimer) clearTimeout(fullReloadTimer)
    fullReloadTimer = setTimeout(() => {
      logger.info(pc.green('page reload ') + pc.dim('(bundled)'), { timestamp: true })
      broadcast({ type: 'hmr:reload' })
    }, 30)
  }
  const broadcast = (payload: unknown) => {
    const data = JSON.stringify(payload)
    for (const ws of wss.clients) {
      if (ws.readyState === 1) ws.send(data)
    }
  }

  const engine = await dev(
    {
      ...inputOptions,
      cwd: config.root,
      // Rolldown bug 规避：inlineConst 与 dev patch 机制冲突（vitejs/vite#21843）
      optimization: { ...inputOptions.optimization, inlineConst: false },
      experimental: {
        ...inputOptions.experimental,
        devMode: {
          lazy: true,
          host: typeof config.server.host === 'string' ? config.server.host : 'localhost',
          port: config.server.port,
        },
      },
    },
    {
      ...outputOptions,
      entryFileNames: 'assets/[name].js',
      chunkFileNames: 'assets/[name]-[hash].js',
      minify: false,
      sourcemap: true,
    },
    {
      watch: { skipWrite: true },
      rebuildStrategy: 'never',
      onOutput(result) {
        if (result instanceof Error) {
          logger.error(pc.red(`[bundled] build error: ${result.message}`), { error: result })
          return
        }
        entryFileNames.clear()
        storeOutput(result)
        debug?.(`bundle output refreshed (${result.output.length} files)`)
      },
      onAdditionalAssets: storeOutput,
      onHmrUpdates(result) {
        if (result instanceof Error) {
          logger.error(pc.red(`[bundled] hmr error: ${result.message}`), { error: result })
          broadcast({ type: 'error', err: { message: result.message, stack: result.stack } })
          return
        }
        const { update, changedFiles } = result
        if (update.type === 'Noop') return
        if (update.type === 'FullReload') {
          debug?.(`full reload: ${update.reason ?? ''}`)
          return scheduleFullReload()
        }
        // Rolldown 等待这个回调结束才能继续重建。不能在这里等待最新产物。
        const { changedIds, staleIds, gen } = update
        logger.info(
          pc.green('hmr update ') +
            pc.dim(changedFiles.map((f) => path.relative(config.root, f)).join(', ')),
          { timestamp: true },
        )
        broadcast({ type: 'hmr:update', changedIds, staleIds, gen })
      },
    },
  )

  try {
    await engine.run()
    await engine.ensureCurrentBuildFinish()
  } catch (error) {
    await engine.close()
    throw error
  }
  const handlePatch = createPatchHandler(engine)
  logger.info(pc.dim(`  bundled dev engine ready (${entryPoints.length} entries, in-memory)`))

  // ── 打包模式专用 ws（默认 DevRuntime 不带子协议，带 ?clientId= 查询）────
  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (req.headers['sec-websocket-protocol'] === 'nasti-hmr') return // unbundled 客户端
    const url = new URL(req.url ?? '/', 'http://localhost')
    const clientId = url.searchParams.get('clientId')
    if (!clientId) return
    wss.handleUpgrade(req, socket, head, (ws) => {
      debug?.(`bundled client connected: ${clientId}`)
      ws.send(JSON.stringify({ type: 'connected' }))
      ws.on('error', (err) => debug?.(`bundled ws error: ${err.message}`))
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw))
          if (msg.type === 'hmr:invalidate') {
            // import.meta.hot.invalidate：保守处理为整页刷新
            scheduleFullReload()
          }
        } catch (err: any) {
          debug?.(`bundled ws message error: ${err.message}`)
        }
      })
    })
  }
  httpServer.on('upgrade', onUpgrade)

  // ── 中间件：懒编译端点 + 内存产物 + index.html ─────────────────────────
  const middleware: BundledDevServer['middleware'] = (req, res, next) => {
    void (async () => {
      const rawUrl = req.url ?? '/'
      const url = new URL(rawUrl, 'http://localhost')
      const pathname = decodeURIComponent(url.pathname)

      if (await handlePatch(req, res, url)) return

      // DefaultDevRuntime 收到 Changed 后会重新加载。取最新产物后再检查 ETag，
      // 即使编辑时没有 WebSocket 连接，刷新页面也不能命中旧代码。
      const fileName = pathname.replace(/^\//, '')
      const isHtml = pathname === '/' || pathname.endsWith('.html')
      if (isHtml || memoryFiles.get(fileName)) await engine.ensureLatestBuildOutput()
      const hit = memoryFiles.get(fileName)
      if (hit) {
        if (req.headers['if-none-match'] === hit.etag) {
          res.statusCode = 304
          res.end()
          return
        }
        res.setHeader('ETag', hit.etag)
        res.setHeader(
          'Content-Type',
          MIME_TYPES[path.extname(fileName)] ?? 'application/octet-stream',
        )
        res.setHeader('Cache-Control', 'no-cache')
        res.end(hit.content)
        return
      }

      if (isHtml) {
        const rawHtml = await readDevHtml(root, config.environments.client?.html)
        if (rawHtml) {
          res.setHeader('Content-Type', 'text/html')
          res.setHeader('Cache-Control', 'no-store')
          res.end(await renderBundledIndexHtml(rawHtml, config, entryFileNames))
          return
        }
      }

      next()
    })().catch((err) => {
      config.logger.error(pc.red(`[bundled] ${err.message}`), { error: err })
      res.statusCode = 500
      res.end(`[nasti bundled] ${err.message}`)
    })
  }

  return {
    middleware,
    async close() {
      if (fullReloadTimer) clearTimeout(fullReloadTimer)
      httpServer.off('upgrade', onUpgrade)
      for (const ws of wss.clients) ws.terminate()
      wss.close()
      await engine.close()
    },
  }
}

// ── React Fast Refresh（bundled 模式三件套）────────────────────────────────

/** 入口 preamble 的虚拟模块 specifier（resolveId 映射到 \0 前缀 id） */
const PREAMBLE_SPEC = 'nasti:react-preamble'
const RESOLVED_PREAMBLE_ID = '\0nasti:react-preamble'
const REFRESH_RUNTIME_URL = '/@react-refresh'

/**
 * 安装 Fast Refresh 全局钩子的 preamble —— 作为 bundle 内模块（而非 HTML 内联
 * script）注入为入口的第一个 import：与 wrapper 产出的 import 共享**同一个**
 * runtime 实例（HTML 路径会经 unbundled 中间件加载出第二个实例，注册表分裂），
 * 且 scope-hoist 后先于 react-dom 执行（renderer 必须注册到已安装的 hook 上）。
 */
const BUNDLED_PREAMBLE_CODE = `
import __rt from ${JSON.stringify(REFRESH_RUNTIME_URL)};
__rt.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
`

/**
 * 原生 wrapper 的运行时契约扩展（plugin-react refresh-runtime 的同款辅助 API，
 * react-refresh 本体没有）：registerExportsForReactRefresh /
 * validateRefreshBoundaryAndEnqueueUpdate / __hmr_import。
 * 实现基于 getReactRefreshRuntimeEsm 已 re-export 的公共 API。
 */
const WRAPPER_RUNTIME_HELPERS = `
// ── viteReactRefreshWrapperPlugin 运行时契约（@vitejs/plugin-react 同款）──
function __isPlainObject(obj) {
  return Object.prototype.toString.call(obj) === '[object Object]' &&
    (obj.constructor === Object || obj.constructor === undefined);
}
function __isCompoundComponent(type) {
  if (!__isPlainObject(type)) return false;
  for (const key in type) {
    if (!isLikelyComponentType(type[key])) return false;
  }
  return true;
}
export function registerExportsForReactRefresh(filename, moduleExports) {
  for (const key in moduleExports) {
    if (key === '__esModule') continue;
    const exportValue = moduleExports[key];
    if (isLikelyComponentType(exportValue)) {
      register(exportValue, filename + ' export ' + key);
    } else if (__isCompoundComponent(exportValue)) {
      for (const subKey in exportValue) {
        register(exportValue[subKey], filename + ' export ' + key + '-' + subKey);
      }
    }
  }
}
let __enqueueTimer;
const __hooks = [];
window.__registerBeforePerformReactRefresh = (cb) => { __hooks.push(cb); };
function __enqueueUpdate() {
  clearTimeout(__enqueueTimer);
  __enqueueTimer = setTimeout(async () => {
    if (__hooks.length) await Promise.all(__hooks.map((cb) => cb()));
    performReactRefresh();
  }, 16);
}
function __predicateOnExport(ignoredExports, moduleExports, predicate) {
  for (const key in moduleExports) {
    if (ignoredExports.includes(key)) continue;
    if (!predicate(key, moduleExports[key])) return key;
  }
  return true;
}
export function validateRefreshBoundaryAndEnqueueUpdate(id, prevExports, nextExports) {
  const ignoredExports = window.__getReactRefreshIgnoredExports?.({ id }) ?? [];
  if (__predicateOnExport(ignoredExports, prevExports, (key) => key in nextExports) !== true) {
    return 'Could not Fast Refresh (export removed)';
  }
  if (__predicateOnExport(ignoredExports, nextExports, (key) => key in prevExports) !== true) {
    return 'Could not Fast Refresh (new export)';
  }
  let hasExports = false;
  const allExportsAreComponentsOrUnchanged = __predicateOnExport(
    ignoredExports,
    nextExports,
    (key, value) => {
      hasExports = true;
      if (isLikelyComponentType(value)) return true;
      if (__isCompoundComponent(value)) return true;
      return prevExports[key] === nextExports[key];
    },
  );
  if (hasExports && allExportsAreComponentsOrUnchanged === true) {
    __enqueueUpdate();
  } else {
    return 'Could not Fast Refresh ("' + allExportsAreComponentsOrUnchanged + '" export is incompatible)';
  }
}
export const __hmr_import = (module) => import(/* @vite-ignore */ module);
`

/**
 * bundle 内的 refresh runtime 虚拟模块 + 入口 preamble 注入。
 * `/@react-refresh` 保留**字面 id**（不映射 \0 前缀）：原生 wrapper 插件自带
 * 该 id 的 resolveId（原样返回且先于一切 JS resolveId 执行，版本 smoke test 验证），
 * 因此只能在 load 阶段按字面 id 提供内容 —— 与 @vitejs/plugin-react 的
 * `load: { filter: exactRegex('/@react-refresh') }` 同款做法。
 */
function createReactRefreshRuntimePlugin(entryPoints: string[]) {
  const entryIds = new Set(entryPoints.map((p) => path.resolve(p)))
  return {
    name: 'nasti:bundled-react-refresh',
    resolveId(source: string) {
      // wrapper 不在场时（理论上不会，防御）也保证 preamble 的 import 可解析
      if (source === REFRESH_RUNTIME_URL) return REFRESH_RUNTIME_URL
      if (source === PREAMBLE_SPEC) return RESOLVED_PREAMBLE_ID
      return null
    },
    load(id: string) {
      if (id === REFRESH_RUNTIME_URL) {
        return { code: getReactRefreshRuntimeEsm() + WRAPPER_RUNTIME_HELPERS, moduleType: 'js' }
      }
      if (id === RESOLVED_PREAMBLE_ID) {
        return { code: BUNDLED_PREAMBLE_CODE, moduleType: 'js' }
      }
      return null
    },
    transform(code: string, id: string) {
      if (!entryIds.has(path.resolve(id.split('?')[0]))) return null
      return { code: `import ${JSON.stringify(PREAMBLE_SPEC)};\n${code}`, map: null }
    },
  }
}

/**
 * .jsx/.tsx 的 OXC refresh 注册转换（$RefreshReg$/$RefreshSig$ 插入）。
 * 必须以 JS 插件形式跑在 wrapper **之前** —— input 级 `transform.jsx` 在插件链
 * 之后才执行，wrapper 的内容过滤（`$RefreshReg$(`）会看不到而静默跳过
 *（版本 smoke test 验证）。node_modules 交给 rolldown 原生转换。
 */
function createBundledOxcRefreshPlugin(config: ResolvedConfig) {
  return {
    name: 'nasti:bundled-oxc-refresh',
    async transform(code: string, id: string) {
      const clean = id.split('?')[0]
      const result = await transformReactCode(clean, code, {
        react: config.react,
        consumer: 'client',
        development: true,
        reactRefresh: true,
        sourcemap: true,
        target: config.build.target,
        onWarning: (message) => config.logger.warn(`[nasti:react] ${message}`),
      })
      if (!result) return null
      return { code: result.code, map: result.map ? JSON.parse(result.map) : undefined }
    },
  }
}

/** index.html：入口 script src 改写到内存产物 + 用户插件 transformIndexHtml。
 *  跳过内置 nasti:html（它注入的 /@nasti/client 与 HTML preamble 都是
 *  unbundled 专属 —— bundled 的 HMR 客户端与 preamble 已在 bundle 内）。 */
async function renderBundledIndexHtml(
  html: string,
  config: ResolvedConfig,
  entryFileNames: Map<string, string>,
): Promise<string> {
  let processed = html
  for (const plugin of config.plugins) {
    if (!plugin.transformIndexHtml || plugin.name === 'nasti:html') continue
    const result = await plugin.transformIndexHtml(processed)
    if (typeof result === 'string') {
      processed = result
    } else if (result && 'html' in result) {
      processed = processHtml(result.html, result.tags)
    } else if (Array.isArray(result)) {
      processed = processHtml(processed, result)
    }
  }
  // 入口 script src → 内存产物 URL
  for (const [facadeModuleId, fileName] of entryFileNames) {
    processed = replaceEntryScript(
      processed,
      facadeModuleId,
      fileName,
      config,
      config.environments.client?.html ?? 'index.html',
      '/',
    )
  }
  return processed
}
